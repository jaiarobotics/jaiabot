#ifndef JAIABOT_SRC_LIB_HUB_CLOUDHUB_CATCH_UP_H
#define JAIABOT_SRC_LIB_HUB_CLOUDHUB_CATCH_UP_H

#include <cstdint>
#include <deque>
#include <map>
#include <optional>
#include <set>
#include <sstream>
#include <string>
#include <vector>

namespace jaiabot
{
namespace hub
{
/// \brief The catch-up upload a field hub owes the CloudHub once the CloudHub's operator has asked
/// for a bot's offload: everything in its minimal and offload directories that the CloudHub
/// doesn't have whole. On the hub the offload was handed to, the logs its pull of that bot
/// delivered go first (pass 1), then the rest (pass 2); other hubs run pass 2 alone.
///
/// Each pass measures what is left to send before uploading it. Requests that arrive before a pass
/// starts share it; one that arrives during pass 2 adds one more pass 2 after it.
class CloudHubCatchUp
{
  public:
    enum class State
    {
        NONE,
        QUEUED,
        MEASURING,
        UPLOADING,
        DONE,
        FAILED
    };

    enum class Dir
    {
        MINIMAL,
        OFFLOAD
    };

    enum class Action
    {
        MEASURE,
        UPLOAD
    };

    struct Step
    {
        Action action;
        Dir dir;
        /// pass 1: only these files of the offload directory; otherwise empty, for all of it
        std::vector<std::string> files;
    };

    enum class Outcome
    {
        SUCCESS,
        // stopped by its time limit or interrupted; carries on at the next step
        INCOMPLETE,
        FAILURE
    };

    struct Config
    {
        /// how long after a request this hub keeps waiting for its pull of the bot once the bot
        /// stops listing this hub as pending
        std::int64_t pull_grace_seconds{600};
        /// the longest this hub waits for its pull of the bot in any case
        std::int64_t pull_wait_limit_seconds{86400};
    };

    CloudHubCatchUp() = default;
    explicit CloudHubCatchUp(Config cfg) : cfg_(cfg) {}

    /// \param chosen_here the CloudHub handed the bot's offload to this hub, so its pull of the
    /// bot is answered first
    /// \param now seconds since the UNIX epoch
    void request(int bot_id, bool chosen_here, std::int64_t now)
    {
        if (!owed())
        {
            bytes_sent_ = 0;
            done_ = false;
        }
        rest_owed_ = true;
        if (chosen_here)
            awaiting_pull_[bot_id] = now;
    }

    /// \brief This hub's pull of the bot finished
    /// \param delivered the files of the offload directory the pull created or changed
    void pull_finished(int bot_id, bool succeeded, const std::vector<std::string>& delivered)
    {
        if (!awaiting_pull_.erase(bot_id))
            return;
        if (succeeded)
            requested_files_.insert(delivered.begin(), delivered.end());
    }

    /// \brief A status from the bot doesn't list this hub as pending, so no pull may be coming
    void pull_not_pending(int bot_id, std::int64_t now)
    {
        auto it = awaiting_pull_.find(bot_id);
        if (it != awaiting_pull_.end() && now - it->second >= cfg_.pull_grace_seconds)
            awaiting_pull_.erase(it);
    }

    void expire(std::int64_t now)
    {
        for (auto it = awaiting_pull_.begin(); it != awaiting_pull_.end();)
        {
            if (now - it->second >= cfg_.pull_wait_limit_seconds)
                it = awaiting_pull_.erase(it);
            else
                ++it;
        }
    }

    /// \brief A step can start
    bool ready() const
    {
        return !running_ && (!plan_.empty() || !requested_files_.empty() || rest_owed_);
    }

    /// \brief The step to run now, if any; report it to finished()
    std::optional<Step> next()
    {
        if (running_)
            return std::nullopt;

        // the requested logs go before the rest, which starts again afterwards
        if (pass_ == Pass::REST && !requested_files_.empty())
        {
            plan_.clear();
            rest_owed_ = true;
        }

        if (plan_.empty())
        {
            measured_.clear();
            if (!requested_files_.empty())
            {
                pass_ = Pass::REQUESTED;
                pass_files_.assign(requested_files_.begin(), requested_files_.end());
                plan_ = {{Action::MEASURE, Dir::OFFLOAD, pass_files_},
                         {Action::UPLOAD, Dir::OFFLOAD, pass_files_}};
            }
            else if (rest_owed_)
            {
                pass_ = Pass::REST;
                rest_owed_ = false;
                plan_ = {{Action::MEASURE, Dir::MINIMAL, {}},
                         {Action::MEASURE, Dir::OFFLOAD, {}},
                         {Action::UPLOAD, Dir::MINIMAL, {}},
                         {Action::UPLOAD, Dir::OFFLOAD, {}}};
            }
            else
            {
                return std::nullopt;
            }
        }

        running_ = true;
        return plan_.front();
    }

    /// \param bytes_to_send what a successful measurement found still to send
    void finished(Outcome outcome, std::optional<std::uint64_t> bytes_to_send = std::nullopt,
                  const std::string& failure_reason = "")
    {
        if (!running_)
            return;
        running_ = false;
        const Step step = plan_.front();

        switch (outcome)
        {
            case Outcome::FAILURE:
                failure_reason_ = failure_reason.empty() ? "failed" : failure_reason;
                return;

            case Outcome::INCOMPLETE:
                failure_reason_.clear();
                if (step.action == Action::UPLOAD)
                    plan_.push_front({Action::MEASURE, step.dir, step.files});
                return;

            case Outcome::SUCCESS: failure_reason_.clear(); break;
        }

        plan_.pop_front();
        if (step.action == Action::MEASURE)
        {
            const std::uint64_t bytes = bytes_to_send.value_or(0);
            auto previous = measured_.find(step.dir);
            if (previous != measured_.end() && previous->second > bytes)
                bytes_sent_ += previous->second - bytes;
            measured_[step.dir] = bytes;
            if (bytes == 0)
                remove_upload(step.dir);
        }
        else
        {
            bytes_sent_ += measured_[step.dir];
            measured_[step.dir] = 0;
        }

        if (plan_.empty())
            finish_pass();
    }

    /// \brief Anything still to send, or a pull still to come whose logs go first
    bool owed() const
    {
        return rest_owed_ || !plan_.empty() || !requested_files_.empty() || !awaiting_pull_.empty();
    }

    State state() const
    {
        if (running_)
            return plan_.front().action == Action::MEASURE ? State::MEASURING : State::UPLOADING;
        if (owed())
            return failure_reason_.empty() ? State::QUEUED : State::FAILED;
        return done_ ? State::DONE : State::NONE;
    }

    /// \brief What the current pass still has to send, as last measured
    std::uint64_t bytes_left() const
    {
        std::uint64_t left = 0;
        for (const auto& [dir, bytes] : measured_) left += bytes;
        return left;
    }

    /// \brief What this catch-up has sent since it was first requested
    std::uint64_t bytes_sent() const { return bytes_sent_; }

    /// \brief Why the last step failed, while it waits to be tried again
    const std::string& failure_reason() const { return failure_reason_; }

    /// \brief What must survive a restart: empty when nothing is owed
    std::string serialize() const
    {
        std::ostringstream out;
        if (rest_owed_ || pass_ == Pass::REST)
            out << "rest\n";
        for (const auto& [bot_id, time] : awaiting_pull_)
            out << "awaiting_pull " << bot_id << " " << time << "\n";
        for (const auto& file : requested_files_) out << "requested_file " << file << "\n";
        return out.str();
    }

    /// \brief Picks up where serialize() left off: whatever was owed is owed again, from the
    /// start of its pass
    void restore(const std::string& text)
    {
        std::istringstream in(text);
        std::string line;
        while (std::getline(in, line))
        {
            std::istringstream fields(line);
            std::string key;
            fields >> key;
            if (key == "rest")
            {
                rest_owed_ = true;
            }
            else if (key == "awaiting_pull")
            {
                int bot_id;
                std::int64_t time;
                if (fields >> bot_id >> time)
                    awaiting_pull_[bot_id] = time;
            }
            else if (key == "requested_file")
            {
                std::string file;
                fields.get();
                std::getline(fields, file);
                if (!file.empty())
                    requested_files_.insert(file);
            }
        }
    }

  private:
    enum class Pass
    {
        NONE,
        REQUESTED,
        REST
    };

    void remove_upload(Dir dir)
    {
        for (auto it = plan_.begin(); it != plan_.end(); ++it)
        {
            if (it->action == Action::UPLOAD && it->dir == dir)
            {
                plan_.erase(it);
                return;
            }
        }
    }

    void finish_pass()
    {
        if (pass_ == Pass::REQUESTED)
            for (const auto& file : pass_files_) requested_files_.erase(file);
        pass_ = Pass::NONE;
        pass_files_.clear();
        measured_.clear();
        done_ = true;
    }

    Config cfg_;

    bool rest_owed_{false};
    // bot -> when the request that this hub pull it arrived
    std::map<int, std::int64_t> awaiting_pull_;
    std::set<std::string> requested_files_;

    Pass pass_{Pass::NONE};
    std::vector<std::string> pass_files_;
    std::deque<Step> plan_;
    std::map<Dir, std::uint64_t> measured_;
    bool running_{false};

    std::uint64_t bytes_sent_{0};
    std::string failure_reason_;
    bool done_{false};
};

/// \brief A file's size and modification time, to tell which files a pull created or changed
struct FileStamp
{
    std::uintmax_t size{0};
    std::int64_t mtime{0};

    bool operator==(const FileStamp& other) const
    {
        return size == other.size && mtime == other.mtime;
    }
    bool operator!=(const FileStamp& other) const { return !(*this == other); }
};

/// \brief Relative path -> stamp of every file in a directory
using DirListing = std::map<std::string, FileStamp>;

/// \brief The files in after that are not in before, or are there with another size or time
inline std::vector<std::string> changed_files(const DirListing& before, const DirListing& after)
{
    std::vector<std::string> changed;
    for (const auto& [path, stamp] : after)
    {
        auto it = before.find(path);
        if (it == before.end() || it->second != stamp)
            changed.push_back(path);
    }
    return changed;
}

} // namespace hub
} // namespace jaiabot

#endif
