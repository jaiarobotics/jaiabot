#ifndef JAIABOT_SRC_LIB_HUB_LOG_TRANSFER_SCHEDULER_H
#define JAIABOT_SRC_LIB_HUB_LOG_TRANSFER_SCHEDULER_H

#include <chrono>
#include <functional>
#include <map>
#include <optional>
#include <set>

namespace jaiabot
{
namespace hub
{
/// \brief Decides which of the hub's background log transfers runs next: syncing the minimal log of
/// a bot this hub can reach, the catch-up upload the CloudHub asked for, and forwarding the hub's
/// minimal and full logs to the CloudHub. One runs at a time, in that order of priority, and none
/// while a full offload runs or is queued.
class LogTransferScheduler
{
  public:
    using Clock = std::chrono::steady_clock;

    struct Config
    {
        bool minimal_sync_enabled{true};
        Clock::duration sync_interval{std::chrono::seconds(60)};

        bool cloudhub_upload_enabled{false};
        Clock::duration cloudhub_minimal_interval{std::chrono::seconds(300)};
        Clock::duration cloudhub_offload_interval{std::chrono::hours(1)};
        Clock::duration cloudhub_retry_interval{std::chrono::seconds(120)};
    };

    enum class Kind
    {
        MINIMAL_SYNC,
        CLOUDHUB_CATCH_UP,
        CLOUDHUB_MINIMAL,
        CLOUDHUB_OFFLOAD
    };

    struct Transfer
    {
        Kind kind;
        int bot_id{0}; // MINIMAL_SYNC only
    };

    enum class Result
    {
        SUCCESS,
        // stopped by its time limit or interrupted; resumes on a later run
        INCOMPLETE,
        FAILURE
    };

    explicit LogTransferScheduler(Config cfg, Clock::time_point now = Clock::now())
        : cfg_(cfg),
          cloudhub_minimal_pending_(cfg.cloudhub_upload_enabled),
          cloudhub_offload_pending_(cfg.cloudhub_upload_enabled),
          next_cloudhub_offload_check_(now + cfg.cloudhub_offload_interval)
    {
    }

    void add_bot(int bot_id) { bots_.insert(bot_id); }

    /// \brief Whether a step of the CloudHub catch-up is waiting to run, whether or not the
    /// CloudHub upload is enabled
    void set_catch_up_ready(bool ready) { catch_up_ready_ = ready; }

    /// \brief Bots whose minimal sync is due, whether or not this hub can reach them
    std::set<int> syncs_due(Clock::time_point now) const
    {
        std::set<int> due;
        if (cfg_.minimal_sync_enabled)
            for (int bot_id : bots_)
                if (sync_due(bot_id, now))
                    due.insert(bot_id);
        return due;
    }

    /// \brief The next transfer to start, if any; the caller must then start it and report it to
    /// finished()
    /// \param reachable whether this hub can reach a bot now
    std::optional<Transfer> next(Clock::time_point now, bool full_offload_busy,
                                 const std::function<bool(int)>& reachable)
    {
        update_full_offload(full_offload_busy);
        if (cfg_.cloudhub_upload_enabled && now >= next_cloudhub_offload_check_)
        {
            cloudhub_offload_pending_ = true;
            next_cloudhub_offload_check_ = now + cfg_.cloudhub_offload_interval;
        }

        if (running_ || full_offload_busy)
            return std::nullopt;

        if (auto bot_id = next_sync_bot(now, reachable))
        {
            last_sync_attempt_[*bot_id] = now;
            last_sync_bot_id_ = *bot_id;
            return start({Kind::MINIMAL_SYNC, *bot_id});
        }

        if (now < cloudhub_retry_after_)
            return std::nullopt;

        if (catch_up_ready_)
            return start({Kind::CLOUDHUB_CATCH_UP});

        if (!cfg_.cloudhub_upload_enabled)
            return std::nullopt;

        if (cloudhub_minimal_pending_ &&
            (!last_cloudhub_minimal_start_ ||
             now >= *last_cloudhub_minimal_start_ + cfg_.cloudhub_minimal_interval))
        {
            last_cloudhub_minimal_start_ = now;
            return start({Kind::CLOUDHUB_MINIMAL});
        }

        if (cloudhub_offload_pending_)
            return start({Kind::CLOUDHUB_OFFLOAD});

        return std::nullopt;
    }

    /// \brief The running transfer should stop: a full offload is waiting
    bool should_interrupt(bool full_offload_busy) const { return running_ && full_offload_busy; }

    void finished(Result result, Clock::time_point now)
    {
        if (!running_)
            return;
        const Transfer transfer = *running_;
        running_.reset();

        switch (transfer.kind)
        {
            case Kind::MINIMAL_SYNC:
                if (result == Result::SUCCESS)
                    last_sync_success_[transfer.bot_id] = now;
                if (result != Result::FAILURE && cfg_.cloudhub_upload_enabled)
                    cloudhub_minimal_pending_ = true;
                break;

            case Kind::CLOUDHUB_MINIMAL:
                if (result == Result::SUCCESS)
                    cloudhub_minimal_pending_ = false;
                else
                    last_cloudhub_minimal_start_.reset();
                break;

            case Kind::CLOUDHUB_OFFLOAD:
                if (result == Result::SUCCESS)
                    cloudhub_offload_pending_ = false;
                break;

            case Kind::CLOUDHUB_CATCH_UP: break;
        }

        if (transfer.kind != Kind::MINIMAL_SYNC && result == Result::FAILURE)
            cloudhub_retry_after_ = now + cfg_.cloudhub_retry_interval;
    }

    const std::optional<Transfer>& running() const { return running_; }

    /// \brief When each bot's minimal log last synced in full
    const std::map<int, Clock::time_point>& last_sync_success() const { return last_sync_success_; }

  private:
    Transfer start(Transfer transfer)
    {
        running_ = transfer;
        return transfer;
    }

    // a finished full offload adds to bot_offload, so it goes on to the CloudHub
    void update_full_offload(bool full_offload_busy)
    {
        if (full_offload_busy_ && !full_offload_busy && cfg_.cloudhub_upload_enabled)
            cloudhub_offload_pending_ = true;
        full_offload_busy_ = full_offload_busy;
    }

    bool sync_due(int bot_id, Clock::time_point now) const
    {
        auto attempt = last_sync_attempt_.find(bot_id);
        return attempt == last_sync_attempt_.end() || now - attempt->second >= cfg_.sync_interval;
    }

    // bots in turn: the first due after the one synced last, wrapping round
    std::optional<int> next_sync_bot(Clock::time_point now,
                                     const std::function<bool(int)>& reachable) const
    {
        if (!cfg_.minimal_sync_enabled)
            return std::nullopt;

        std::optional<int> first_due;
        for (int bot_id : bots_)
        {
            if (!sync_due(bot_id, now) || !reachable(bot_id))
                continue;
            if (last_sync_bot_id_ && bot_id > *last_sync_bot_id_)
                return bot_id;
            if (!first_due)
                first_due = bot_id;
        }
        return first_due;
    }

    Config cfg_;
    std::optional<Transfer> running_;
    bool full_offload_busy_{false};

    std::set<int> bots_;
    std::map<int, Clock::time_point> last_sync_attempt_;
    std::map<int, Clock::time_point> last_sync_success_;
    std::optional<int> last_sync_bot_id_;

    bool catch_up_ready_{false};
    bool cloudhub_minimal_pending_;
    bool cloudhub_offload_pending_;
    std::optional<Clock::time_point> last_cloudhub_minimal_start_;
    Clock::time_point next_cloudhub_offload_check_;
    Clock::time_point cloudhub_retry_after_{Clock::time_point::min()};
};

} // namespace hub
} // namespace jaiabot

#endif
