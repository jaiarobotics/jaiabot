// Copyright 2026:
//   JaiaRobotics LLC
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
struct MotorTemperatureCheck;
#else
// The thermistor can only be read with the motor stopped, which station keeping allows.
struct MotorTemperatureCheck
    : boost::statechart::state<MotorTemperatureCheck, Task>,
      Notify<MotorTemperatureCheck, protobuf::IN_MISSION__UNDERWAY__TASK__MOTOR_TEMPERATURE_CHECK,
             protobuf::SETPOINT_IVP_HELM>
{
    using StateBase = boost::statechart::state<MotorTemperatureCheck, Task>;

    MotorTemperatureCheck(typename StateBase::my_context c) : StateBase(c)
    {
        boost::optional<protobuf::MissionPlan::Goal> goal = context<InMission>().current_goal();

        IvPBehaviorUpdate update;
        if (goal)
            update = create_location_stationkeep_update(
                goal->location(), this->machine().transit_speed_with_units(),
                this->machine().mission_plan().speeds().stationkeep_outer_with_units(),
                this->machine().geodesy());
        else
            update = create_center_activate_stationkeep_update(
                this->machine().transit_speed_with_units(),
                this->machine().mission_plan().speeds().stationkeep_outer_with_units());
        this->interprocess().template publish<groups::mission_ivp_behavior_update>(update);
    }

    ~MotorTemperatureCheck()
    {
        IvPBehaviorUpdate update;
        update.mutable_stationkeep()->set_active(false);
        this->interprocess().template publish<groups::mission_ivp_behavior_update>(update);
    }

    void loop(const EvLoop&)
    {
        using goby::glog;
        const auto& check = this->machine().motor_temperature_check();
        auto now = goby::time::SteadyClock::now();

        if (now - start_ >= std::chrono::seconds(check.max_station_keep_time()))
        {
            glog.is_warn() && glog << "Motor temperature check timed out after "
                                   << check.max_station_keep_time() << " s"
                                   << (hot_ ? " with the motor still hot" : "") << ", diving"
                                   << std::endl;
            this->machine().erase_warning(protobuf::WARNING__VEHICLE__MOTOR_TEMPERATURE_HIGH);
            dive(hot_);
            return;
        }

        if (!this->machine().motor_temperature_settled())
            return;

        auto temperature = this->machine().mean_motor_temperature();
        if (!temperature)
        {
            // no thermistor data at all, motor running or not: don't hold up the dive
            auto last = this->machine().last_motor_temperature_sample_time();
            if (!last || now - *last > no_readings_timeout_)
            {
                glog.is_warn() && glog << "No motor temperature readings, diving" << std::endl;
                dive();
            }
            return;
        }

        if (is_thermistor_fault(*temperature))
        {
            // jaiabot_health reports WARNING__MOTOR_THERMISTOR_FAULT
            glog.is_warn() && glog << "Motor temperature " << *temperature
                                   << " C is a thermistor fault reading, diving" << std::endl;
            dive();
            return;
        }

        if (!hot_ && *temperature < check.hot_temperature())
        {
            glog.is_debug1() && glog << "Motor temperature " << *temperature << " C, diving"
                                     << std::endl;
            this->machine().erase_warning(protobuf::WARNING__VEHICLE__MOTOR_TEMPERATURE_HIGH);
            dive();
            return;
        }

        if (!hot_)
        {
            hot_ = true;
            this->machine().insert_warning(protobuf::WARNING__VEHICLE__MOTOR_TEMPERATURE_HIGH);
            glog.is_warn() && glog << "Motor temperature " << *temperature << " C is at or above "
                                   << check.hot_temperature()
                                   << " C, station keeping until it cools to "
                                   << check.resume_temperature() << " C" << std::endl;
        }

        if (*temperature <= check.resume_temperature())
        {
            glog.is_warn() && glog << "Motor cooled to " << *temperature << " C, diving"
                                   << std::endl;
            this->machine().erase_warning(protobuf::WARNING__VEHICLE__MOTOR_TEMPERATURE_HIGH);
            dive();
        }
    }

    // the ends of jaiabot_health's thermistor table (-39 F and 351 F): readings clamp there
    // when the thermistor or its harness is open or shorted
    static bool is_thermistor_fault(double celsius) { return celsius <= -39 || celsius >= 177; }

    using reactions =
        boost::mpl::list<boost::statechart::in_state_reaction<EvLoop, MotorTemperatureCheck,
                                                              &MotorTemperatureCheck::loop>,
                         boost::statechart::transition<EvMotorTemperatureChecked, Dive>>;

  private:
    void dive(bool motor_temperature_high = false)
    {
        context<Task>().task_packet().mutable_dive()->set_motor_temperature_high(
            motor_temperature_high);
        post_event(EvMotorTemperatureChecked());
    }

    goby::time::SteadyClock::time_point start_{goby::time::SteadyClock::now()};
    bool hot_{false};
    const std::chrono::seconds no_readings_timeout_{5};
};
#endif
