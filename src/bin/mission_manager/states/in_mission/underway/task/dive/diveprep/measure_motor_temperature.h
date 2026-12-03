// Copyright 2026:
//   JaiaRobotics LLC
// File authors:
//   Nick Marshall <nick.marshall@jaia.tech>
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
struct MeasureMotorTemperature;
#else
// The thermistor can only be read with the motor stopped, so the reading is taken on a plain
// stop; only a hot motor goes on to station keep.
struct MeasureMotorTemperature : boost::statechart::state<MeasureMotorTemperature, DivePrep>,
                                 AppMethodsAccess<MeasureMotorTemperature>
{
    using StateBase = boost::statechart::state<MeasureMotorTemperature, DivePrep>;

    MeasureMotorTemperature(typename StateBase::my_context c) : StateBase(c)
    {
        if (!context<Dive>().motor_temperature_check_due())
        {
            post_event(EvMotorTemperatureChecked());
            return;
        }

        context<Dive>().dive_packet().set_motor_temperature_high(false);
        this->machine().set_setpoint_type(protobuf::SETPOINT_STOP);
        context<DivePrep>().publish_stop_setpoint();

        // arrived with the motor already stopped
        if (const auto& reading = this->machine().settled_motor_temperature())
            measured(*reading);
    }

    void loop(const EvLoop&)
    {
        context<DivePrep>().publish_stop_setpoint();

        // a stopped Arduino reports about once a second
        auto timeout = std::chrono::duration<double>(
                           this->machine().motor_temperature_check().pause_duration()) +
                       no_readings_timeout_;
        if (goby::time::SteadyClock::now() - start_ >= timeout)
        {
            glog.is_warn() && glog << (this->machine().motor_stopped()
                                           ? "No motor temperature readings, diving"
                                           : "Motor not reported stopped, diving without a "
                                             "motor temperature reading")
                                   << std::endl;
            post_event(EvMotorTemperatureChecked());
        }
    }

    void measured(const EvMotorTemperature& reading)
    {
        if (decided_)
            return;
        decided_ = true;

        const auto& check = this->machine().motor_temperature_check();
        context<Dive>().dive_packet().set_motor_temperature(reading.celsius);

        if (reading.fault)
        {
            // jaiabot_health reports WARNING__MOTOR_THERMISTOR_FAULT
            glog.is_warn() && glog << "Motor temperature " << reading.celsius
                                   << " C is a thermistor fault reading, diving" << std::endl;
            post_event(EvMotorTemperatureChecked());
        }
        else if (reading.celsius < check.hot_temperature())
        {
            glog.is_debug1() && glog << "Motor temperature " << reading.celsius << " C, diving"
                                     << std::endl;
            post_event(EvMotorTemperatureChecked());
        }
        else
        {
            glog.is_warn() && glog << "Motor temperature " << reading.celsius
                                   << " C is at or above " << check.hot_temperature()
                                   << " C, station keeping until it cools to "
                                   << check.resume_temperature() << " C" << std::endl;
            post_event(EvMotorHot());
        }
    }

    using reactions = boost::mpl::list<
        boost::statechart::in_state_reaction<EvLoop, MeasureMotorTemperature,
                                             &MeasureMotorTemperature::loop>,
        boost::statechart::in_state_reaction<EvMotorTemperature, MeasureMotorTemperature,
                                             &MeasureMotorTemperature::measured>,
        boost::statechart::transition<EvMotorTemperatureChecked, StopForDescent>,
        boost::statechart::transition<EvMotorHot, WaitForMotorToCool>>;

  private:
    goby::time::SteadyClock::time_point start_{goby::time::SteadyClock::now()};
    const std::chrono::seconds no_readings_timeout_{3};
    bool decided_{false};
};
#endif
