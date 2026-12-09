#ifndef JAIABOT_SRC_LIB_DATA_OFFLOAD_COMMANDING_HUBS_H
#define JAIABOT_SRC_LIB_DATA_OFFLOAD_COMMANDING_HUBS_H

#include <algorithm>
#include <map>

#include <google/protobuf/repeated_field.h>

#include "jaiabot/messages/mission.pb.h"

namespace jaiabot
{
namespace data_offload
{
/// \brief The hubs that have commanded a full data offload since the bot entered post-deployment,
/// with each one's result, and whether the offloaded logs may now be archived
///
/// The logs stay staged until every commanding hub has reported, or the bot leaves
/// post-deployment, and are archived only if at least one of those hubs got them.
class CommandingHubs
{
  public:
    using Result = protobuf::DataOffloadHub::Result;

    /// \brief Forget every hub, ready for the next time the bot enters post-deployment
    void clear()
    {
        hubs_.clear();
        archived_ = false;
    }

    /// \brief A hub commanded an offload; a hub that commands again is offered the logs again
    /// \return false if the logs have already been archived, so there is nothing left to offer
    bool add(int hub_id)
    {
        if (archived_)
            return false;
        hubs_[hub_id] = protobuf::DataOffloadHub::PENDING;
        return true;
    }

    /// \brief A hub reported how its copy went
    /// \return false, and nothing changes, unless the hub is still pending
    bool record(int hub_id, bool succeeded)
    {
        auto it = hubs_.find(hub_id);
        if (it == hubs_.end() || it->second != protobuf::DataOffloadHub::PENDING)
            return false;
        it->second =
            succeeded ? protobuf::DataOffloadHub::SUCCEEDED : protobuf::DataOffloadHub::FAILED;
        return true;
    }

    /// \brief The bot left post-deployment: a hub that hasn't reported can no longer copy the logs
    void fail_pending()
    {
        for (auto& [hub_id, result] : hubs_)
        {
            if (result == protobuf::DataOffloadHub::PENDING)
                result = protobuf::DataOffloadHub::FAILED;
        }
    }

    bool empty() const { return hubs_.empty(); }
    bool any_pending() const { return any(protobuf::DataOffloadHub::PENDING); }
    bool any_succeeded() const { return any(protobuf::DataOffloadHub::SUCCEEDED); }
    bool all_failed() const
    {
        return !hubs_.empty() &&
               std::all_of(hubs_.begin(), hubs_.end(), [](const auto& hub)
                           { return hub.second == protobuf::DataOffloadHub::FAILED; });
    }

    /// \return true once every commanding hub has reported (or counts as failed) and at least one
    /// of them has the logs, until set_archived()
    bool should_archive() const { return !archived_ && !any_pending() && any_succeeded(); }
    void set_archived() { archived_ = true; }
    bool archived() const { return archived_; }

    const std::map<int, Result>& hubs() const { return hubs_; }

    /// \brief Fill a status field with at most max_size hubs, pending ones first
    void populate(google::protobuf::RepeatedPtrField<protobuf::DataOffloadHub>* field,
                  int max_size) const
    {
        field->Clear();
        for (bool pending : {true, false})
        {
            for (const auto& [hub_id, result] : hubs_)
            {
                if ((result == protobuf::DataOffloadHub::PENDING) != pending ||
                    field->size() >= max_size)
                    continue;
                auto* hub = field->Add();
                hub->set_hub_id(hub_id);
                hub->set_result(result);
            }
        }
    }

  private:
    bool any(Result result) const
    {
        return std::any_of(hubs_.begin(), hubs_.end(),
                           [result](const auto& hub) { return hub.second == result; });
    }

    std::map<int, Result> hubs_;
    bool archived_{false};
};

} // namespace data_offload
} // namespace jaiabot

#endif
