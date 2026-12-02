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
struct WaitForMotorToCool;
#else
struct WaitForMotorToCool : boost::statechart::state<WaitForMotorToCool, DivePrep>,
                            AppMethodsAccess<WaitForMotorToCool>
{
    using StateBase = boost::statechart::state<WaitForMotorToCool, DivePrep>;

    WaitForMotorToCool(typename StateBase::my_context c) : StateBase(c)
    {
        this->machine().insert_warning(protobuf::WARNING__VEHICLE__MOTOR_TEMPERATURE_HIGH);
        // the helm's station keeping courses are only relayed for SETPOINT_IVP_HELM
        this->machine().set_setpoint_type(protobuf::SETPOINT_IVP_HELM);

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

    ~WaitForMotorToCool()
    {
        IvPBehaviorUpdate update;
        update.mutable_stationkeep()->set_active(false);
        this->interprocess().template publish<groups::mission_ivp_behavior_update>(update);
        this->machine().erase_warning(protobuf::WARNING__VEHICLE__MOTOR_TEMPERATURE_HIGH);
    }

    void loop(const EvLoop&)
    {
        const auto& check = this->machine().motor_temperature_check();

        if (goby::time::SteadyClock::now() - start_ >=
            std::chrono::seconds(check.max_station_keep_time()))
        {
            glog.is_warn() && glog << "Motor still hot after station keeping for "
                                   << check.max_station_keep_time() << " s, diving" << std::endl;
            context<Dive>().dive_packet().set_motor_temperature_high(true);
            post_event(EvMotorTemperatureChecked());
        }
    }

    // while station keeping the motor stops whenever the bot is inside the inner radius
    void measured(const EvMotorTemperature& reading)
    {
        const auto& check = this->machine().motor_temperature_check();
        context<Dive>().dive_packet().set_motor_temperature(reading.celsius);

        if (reading.fault)
        {
            glog.is_warn() && glog << "Motor temperature " << reading.celsius
                                   << " C is a thermistor fault reading, diving" << std::endl;
            post_event(EvMotorTemperatureChecked());
        }
        else if (reading.celsius <= check.resume_temperature())
        {
            glog.is_warn() && glog << "Motor cooled to " << reading.celsius << " C, diving"
                                   << std::endl;
            post_event(EvMotorTemperatureChecked());
        }
    }

    using reactions = boost::mpl::list<
        boost::statechart::in_state_reaction<EvLoop, WaitForMotorToCool, &WaitForMotorToCool::loop>,
        boost::statechart::in_state_reaction<EvMotorTemperature, WaitForMotorToCool,
                                             &WaitForMotorToCool::measured>,
        boost::statechart::transition<EvMotorTemperatureChecked, StopForDescent>>;

  private:
    goby::time::SteadyClock::time_point start_{goby::time::SteadyClock::now()};
};
#endif
