#ifndef JAIABOT_PID_CONTROL_PID_HANDOVER_H
#define JAIABOT_PID_CONTROL_PID_HANDOVER_H

#include "PID/PID.h"

namespace jaiabot
{
namespace apps
{
// For an output that several PIDs and manual control take turns to set: a PID taking over
// starts afresh, as its integral and last input date from when it last had the output
class PidHandover
{
  public:
    void release() { active_ = nullptr; }

    void compute(Pid& pid)
    {
        if (!pid.need_compute())
            return;

        // Reset only now: the input can still change while the PID waits out its sample period
        if (&pid != active_)
        {
            pid.reset();
            active_ = &pid;
        }

        pid.compute();
    }

  private:
    const Pid* active_{nullptr};
};

} // namespace apps
} // namespace jaiabot

#endif
