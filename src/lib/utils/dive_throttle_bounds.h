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
    /// Clears a zero net buoyancy throttle that is outside the throttle range, or that would
    /// leave the depth PID no output range
    /// \return false if the throttle was cleared
    static bool clear_unusable_zero_net_buoyancy(protobuf::Bounds& bounds)
    {
        if (!bounds.motor().has_throttle_zero_net_buoyancy())
            return true;

        const int throttle = bounds.motor().throttle_zero_net_buoyancy();
        if (throttle >= throttle_min && throttle < -depth_pid_output_min)
            return true;

        bounds.mutable_motor()->clear_throttle_zero_net_buoyancy();
        return false;
    }

    /// Fields that are not set in bounds, and an unusable zero net buoyancy throttle, keep
    /// their current value
    /// \return false if the zero net buoyancy throttle in bounds was refused
    bool merge(const protobuf::Bounds& bounds)
    {
        protobuf::Bounds usable_bounds = bounds;
        const bool accepted = clear_unusable_zero_net_buoyancy(usable_bounds);
        bounds_.MergeFrom(usable_bounds);
        return accepted;
    }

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

    /// The depth PID's output is offset by the zero net buoyancy throttle to give the motor
    /// throttle, so its output range has to follow that throttle
    template <typename DepthPid> void limit_depth_pid(DepthPid& pid) const
    {
        pid.set_limits(depth_pid_output_min, -throttle_zero_net_buoyancy());
    }

    float motor_throttle(float depth_pid_output) const
    {
        return depth_pid_output + throttle_zero_net_buoyancy();
    }

  private:
    static constexpr int throttle_min{-100};
    static constexpr int depth_pid_output_min{-100};

    protobuf::Bounds bounds_;
};

} // namespace utils
} // namespace jaiabot

#endif
