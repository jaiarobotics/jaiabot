#ifndef JAIABOT_SRC_LIB_DATA_OFFLOAD_PULL_TRIGGER_H
#define JAIABOT_SRC_LIB_DATA_OFFLOAD_PULL_TRIGGER_H

#include <algorithm>
#include <chrono>
#include <map>
#include <set>

#include <google/protobuf/repeated_field.h>

#include "jaiabot/messages/mission.pb.h"

namespace jaiabot
{
namespace data_offload
{
/// jaiahub-dataoffload.sh exits with this when another hub was still copying from the bot when its
/// wait for the lock ran out
constexpr int lock_busy_exit_code{75};
/// jaiahub-dataoffload.sh prints these when it starts waiting for, and when it gets, the lock
constexpr const char* lock_waiting_marker{"jaia-offload: waiting for another hub"};
constexpr const char* lock_acquired_marker{"jaia-offload: copying"};

/// \brief Decides when a hub pulls a bot's full offload: only while the bot lists this hub as a
/// pending commanding hub, and only once this hub has heard the bot on Wi-Fi itself
class PullTrigger
{
  public:
    using Clock = std::chrono::steady_clock;

    /// \param wifi_freshness how recently this hub must have heard the bot on Wi-Fi to reach it
    /// \param result_grace how long after reporting a result this hub waits for the bot to take it
    /// before pulling again for a bot that still lists it as pending
    PullTrigger(int hub_id, Clock::duration wifi_freshness, Clock::duration result_grace)
        : hub_id_(hub_id), wifi_freshness_(wifi_freshness), result_grace_(result_grace)
    {
    }

    /// \brief This hub heard a status from the bot on Wi-Fi itself, not relayed by another hub
    void heard_on_wifi(int bot_id, Clock::time_point now) { last_wifi_[bot_id] = now; }

    /// \brief A status from the bot, heard directly or relayed
    /// \param always_reachable the hub reaches the bot without Wi-Fi (simulation on one machine)
    /// \param busy a pull from this bot is already queued or running
    /// \return true if a pull should be queued now
    bool on_status(int bot_id,
                   const google::protobuf::RepeatedPtrField<protobuf::DataOffloadHub>& hubs,
                   bool always_reachable, bool busy, Clock::time_point now)
    {
        auto own =
            std::find_if(hubs.begin(), hubs.end(), [this](const protobuf::DataOffloadHub& hub)
                         { return static_cast<int>(hub.hub_id()) == hub_id_; });

        if (own == hubs.end() || own->result() != protobuf::DataOffloadHub::PENDING)
        {
            reported_.erase(bot_id);
            waiting_for_wifi_.erase(bot_id);
            waiting_for_other_hub_.erase(bot_id);
            return false;
        }

        if (busy)
        {
            waiting_for_wifi_.erase(bot_id);
            return false;
        }

        auto reported_it = reported_.find(bot_id);
        if (reported_it != reported_.end() && now < reported_it->second + result_grace_)
            return false;

        auto wifi_it = last_wifi_.find(bot_id);
        const bool reachable = always_reachable || (wifi_it != last_wifi_.end() &&
                                                    now < wifi_it->second + wifi_freshness_);
        if (!reachable)
        {
            waiting_for_wifi_.insert(bot_id);
            return false;
        }

        waiting_for_wifi_.erase(bot_id);
        reported_.erase(bot_id);
        return true;
    }

    /// \brief This hub sent the bot its result for a pull
    void reported(int bot_id, Clock::time_point now)
    {
        reported_[bot_id] = now;
        waiting_for_other_hub_.erase(bot_id);
    }

    /// \brief A pull ended without copying, as another hub was still copying from the bot
    void lock_busy(int bot_id) { waiting_for_other_hub_.insert(bot_id); }

    /// \brief Bots that list this hub as pending but that it hasn't heard on Wi-Fi
    const std::set<int>& waiting_for_wifi() const { return waiting_for_wifi_; }

    /// \brief Bots whose pull last ended waiting for another hub's copy, until this hub pulls again
    const std::set<int>& waiting_for_other_hub() const { return waiting_for_other_hub_; }

  private:
    int hub_id_;
    Clock::duration wifi_freshness_;
    Clock::duration result_grace_;
    std::map<int, Clock::time_point> last_wifi_;
    std::map<int, Clock::time_point> reported_;
    std::set<int> waiting_for_wifi_;
    std::set<int> waiting_for_other_hub_;
};

} // namespace data_offload
} // namespace jaiabot

#endif
