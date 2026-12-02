#ifndef JAIABOT_SRC_LIB_HUB_LATEST_STATUS_TIMES_H
#define JAIABOT_SRC_LIB_HUB_LATEST_STATUS_TIMES_H

#include <chrono>
#include <cstdint>
#include <map>

namespace jaiabot
{
namespace hub
{
/// \brief The newest status time from each bot or hub, so a hub can drop the older statuses that
/// another hub's newest-first status queue relays after a newer one
class LatestStatusTimes
{
  public:
    /// \param max_relay_delay the longest another hub's status queue can hold a status back
    explicit LatestStatusTimes(std::chrono::microseconds max_relay_delay)
        : max_relay_delay_(max_relay_delay.count())
    {
    }

    /// \return false for a relayed status older than the newest from the same bot or hub, true
    /// otherwise
    bool accept(int id, std::uint64_t time, bool relayed)
    {
        auto [it, first] = newest_.emplace(id, time);
        if (first)
            return true;

        auto& newest = it->second;
        // further back than relaying can delay a status: the sender's clock went back
        const bool clock_went_back = time + max_relay_delay_ < newest;
        if (relayed && time < newest && !clock_went_back)
            return false;

        if (time > newest || clock_went_back)
            newest = time;
        return true;
    }

  private:
    std::uint64_t max_relay_delay_;
    std::map<int, std::uint64_t> newest_;
};

} // namespace hub
} // namespace jaiabot

#endif
