// Copyright 2026:
//   JaiaRobotics LLC
// File authors:
//   Toby Schneider <toby@gobysoft.org>
//   Ed Sanville <edsanville@gmail.com>
//   Matthew Ferro <matt.ferro@jaia.tech>
//
//
// This file is part of the JaiaBot Project Binaries
// ("The Jaia Binaries").
//
// The Jaia Binaries are free software: you can redistribute them and/or modify
// them under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 2 of the License, or
// (at your option) any later version.
//
// The Jaia Binaries are distributed in the hope that they will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with the Jaia Binaries.  If not, see <http://www.gnu.org/licenses/>.

#ifdef JAIABOT_MISSION_MANAGER_FWD_DECL
struct DivePrep;
#else
struct DivePrep : boost::statechart::state<DivePrep, Dive, diveprep::MeasureMotorTemperature>,
                  Notify<DivePrep, protobuf::IN_MISSION__UNDERWAY__TASK__DIVE__DIVE_PREP,
                         protobuf::SETPOINT_STOP>
{
    using StateBase = boost::statechart::state<DivePrep, Dive, diveprep::MeasureMotorTemperature>;

    DivePrep(typename StateBase::my_context c) : StateBase(c) {}

    ~DivePrep()
    {
        if (machine().gps_tpv().has_location())
        {
            const auto& pos = machine().gps_tpv().location();
            auto& start = *context<Dive>().dive_packet().mutable_start_location();
            start.set_lat_with_units(pos.lat_with_units());
            start.set_lon_with_units(pos.lon_with_units());
        }
        else if (cfg().reacquire_gps_timeout() > 0)
        {
            // STORM: report 0,0 so the user can see the dive happened without a fix
            auto& start = *context<Dive>().dive_packet().mutable_start_location();
            start.set_lat(0);
            start.set_lon(0);
        }

        // This makes sure we capture the pressure before the dive begins
        // Then we can adjust pressure accordingly
        this->machine().set_start_of_dive_pressure(this->machine().current_pressure());

        // Calculate and set the depth of our pressure sensor at the start of our dive according to the vehicle's pitch and waterline
        this->machine().calculate_start_of_dive_depth(this->machine().latest_pitch());

        glog.is_debug1() &&
            glog << "Start of Dive Pitch: " << this->machine().latest_pitch().value() << " degrees"
                 << std::endl;
        glog.is_debug1() && glog << "Start of Dive Depth: " << this->machine().start_of_dive_depth()
                                 << " meters" << std::endl;
    }

    void publish_stop_setpoint()
    {
        protobuf::DesiredSetpoints setpoint_msg;
        setpoint_msg.set_type(protobuf::SETPOINT_STOP);
        interprocess().publish<jaiabot::groups::desired_setpoints>(setpoint_msg);
    }

    using reactions = boost::statechart::transition<EvDivePrepComplete, PoweredDescent>;
};
#endif

namespace diveprep
{

#include "diveprep/measure_motor_temperature.h"
#include "diveprep/stop_for_descent.h"
#include "diveprep/wait_for_motor_to_cool.h"

} // namespace diveprep
