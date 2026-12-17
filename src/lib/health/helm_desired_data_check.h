#ifndef JAIABOT_SRC_LIB_HEALTH_HELM_DESIRED_DATA_CHECK_H
#define JAIABOT_SRC_LIB_HEALTH_HELM_DESIRED_DATA_CHECK_H

#include <optional>

#include <goby/time/steady_clock.h>

namespace jaiabot
{
namespace health
{
// The helm sends nothing during a dive, and its first desired course follows the start of the
// next transit by a few hundred ms, so it gets a grace period from the start of each transit
class HelmDesiredDataCheck
{
  public:
    using Clock = goby::time::SteadyClock;

    explicit HelmDesiredDataCheck(Clock::duration grace_period) : grace_period_(grace_period) {}

    void set_in_transit(bool in_transit, Clock::time_point now)
    {
        if (!in_transit)
            transit_start_.reset();
        else if (!transit_start_)
            transit_start_ = now;
    }

    bool in_transit() const { return transit_start_.has_value(); }

    bool no_desired_data(bool desired_data_received, Clock::time_point now) const
    {
        return in_transit() && !desired_data_received && now - *transit_start_ >= grace_period_;
    }

  private:
    Clock::duration grace_period_;
    std::optional<Clock::time_point> transit_start_;
};
} // namespace health
} // namespace jaiabot

#endif
