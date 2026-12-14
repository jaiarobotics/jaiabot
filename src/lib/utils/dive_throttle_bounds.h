#ifndef JAIABOT_UTILS_DIVE_THROTTLE_BOUNDS_H
#define JAIABOT_UTILS_DIVE_THROTTLE_BOUNDS_H

#include "jaiabot/messages/bounds.pb.h"

namespace jaiabot
{
namespace utils
{
/// \brief Motor throttles (percent) used while diving, from the configured bounds and any
/// later changes to them
class DiveThrottleBounds
{
  public:
    /// Fields that are not set in bounds keep their current value
    void merge(const protobuf::Bounds& bounds) { bounds_.MergeFrom(bounds); }

    int throttle_zero_net_buoyancy() const
    {
        return bounds_.motor().has_throttle_zero_net_buoyancy()
                   ? bounds_.motor().throttle_zero_net_buoyancy()
                   : -35;
    }

    int throttle_dive() const
    {
        return bounds_.motor().has_throttle_dive() ? bounds_.motor().throttle_dive() : -35;
    }

    int throttle_ascent() const
    {
        return bounds_.motor().has_throttle_ascent() ? bounds_.motor().throttle_ascent() : 25;
    }

  private:
    protobuf::Bounds bounds_;
};

} // namespace utils
} // namespace jaiabot

#endif
