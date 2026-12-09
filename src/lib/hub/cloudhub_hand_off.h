#ifndef JAIABOT_SRC_LIB_HUB_CLOUDHUB_HAND_OFF_H
#define JAIABOT_SRC_LIB_HUB_CLOUDHUB_HAND_OFF_H

#include <chrono>
#include <cstdint>
#include <map>
#include <optional>

#include "jaiabot/messages/hub.pb.h"
#include "jaiabot/messages/jaia_dccl.pb.h"
#include "jaiabot/utils/ip.h"

namespace jaiabot
{
namespace hub
{
inline bool is_offload_command(const protobuf::Command& command)
{
    return command.type() == protobuf::Command::RECOVERED ||
           command.type() == protobuf::Command::RETRY_DATA_OFFLOAD;
}

/// \brief Which field hub the CloudHub hands its operator's offload command for a bot to: the one
/// that most recently reached the bot, however long ago, as the latest status from each hub says
class CloudHubHandOff
{
  public:
    using Clock = std::chrono::steady_clock;

    struct HandOff
    {
        /// unset when refused, as no field hub had reached the bot
        std::optional<int> hub_id;
        std::uint64_t time{0};
    };

    /// \param received when this hub received the status
    void on_hub_status(const protobuf::HubStatus& status, Clock::time_point received)
    {
        const int hub_id = status.hub_id();
        if (hub_id == jaiabot::ip::cloudhub_id)
            return;

        auto& reached = reached_[hub_id];
        reached.clear();
        for (const auto& bot : status.reached_bot())
            reached[bot.bot_id()] = std::chrono::floor<std::chrono::seconds>(
                received - std::chrono::seconds(bot.last_reached_age()));
    }

    /// \return the hub that most recently reached the bot, the lowest id of those that reached it
    /// in the same second, or none if no field hub has
    std::optional<int> choose(int bot_id) const
    {
        std::optional<int> chosen;
        Clock::time_point chosen_time;
        for (const auto& [hub_id, reached] : reached_)
        {
            auto it = reached.find(bot_id);
            if (it == reached.end())
                continue;
            if (!chosen || it->second > chosen_time)
            {
                chosen = hub_id;
                chosen_time = it->second;
            }
        }
        return chosen;
    }

    void record(int bot_id, std::optional<int> hub_id, std::uint64_t time)
    {
        hand_offs_[bot_id] = {hub_id, time};
    }

    /// \brief The latest offload command for each bot, and the hub it was handed to
    const std::map<int, HandOff>& hand_offs() const { return hand_offs_; }

  private:
    // hub -> bot -> when that hub last reached the bot
    std::map<int, std::map<int, Clock::time_point>> reached_;
    std::map<int, HandOff> hand_offs_;
};

/// \brief An offload command from the CloudHub's operator, relayed to this field hub
struct CloudHubOffloadRequest
{
    int bot_id;
    /// the CloudHub handed the offload to this hub, so this hub pulls the bot's logs
    bool chosen_here;
};

inline std::optional<CloudHubOffloadRequest>
cloudhub_offload_request(const protobuf::Hub2HubCommand& relayed, int own_hub_id)
{
    if (own_hub_id == jaiabot::ip::cloudhub_id ||
        static_cast<int>(relayed.hub_id()) != jaiabot::ip::cloudhub_id ||
        !relayed.has_command_for_bot() || !is_offload_command(relayed.command_for_bot()))
        return std::nullopt;

    const auto& command = relayed.command_for_bot();
    return CloudHubOffloadRequest{static_cast<int>(command.bot_id()),
                                  command.has_from_hub_id() &&
                                      static_cast<int>(command.from_hub_id()) == own_hub_id};
}

} // namespace hub
} // namespace jaiabot

#endif
