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
// With the motor temperature check on, a planned dive first station keeps at the dive waypoint
// until the motor is cool enough; the thermistor can only be read with the motor stopped.
struct DivePrep : boost::statechart::state<DivePrep, Dive>,
                  Notify<DivePrep, protobuf::IN_MISSION__UNDERWAY__TASK__DIVE__DIVE_PREP,
                         protobuf::SETPOINT_STOP>
{
    using StateBase = boost::statechart::state<DivePrep, Dive>;

    DivePrep(typename StateBase::my_context c) : StateBase(c)
    {
        if (context<Dive>().motor_temperature_check_due())
            start_motor_temperature_check();
        else
            start_prep();

        loop(EvLoop());
    }

    ~DivePrep()
    {
        stop_station_keeping();
        if (checking_motor_temperature_)
            this->machine().erase_warning(protobuf::WARNING__VEHICLE__MOTOR_TEMPERATURE_HIGH);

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

    void loop(const EvLoop&)
    {
        if (checking_motor_temperature_)
        {
            check_motor_temperature();
            return;
        }

        protobuf::DesiredSetpoints setpoint_msg;
        setpoint_msg.set_type(protobuf::SETPOINT_STOP);
        interprocess().publish<jaiabot::groups::desired_setpoints>(setpoint_msg);

        goby::time::SteadyClock::time_point current_clock = goby::time::SteadyClock::now();

        if (current_clock >= dive_prep_timeout_)
        {
            glog.is_debug2() && glog << "DivePrep completed" << std::endl;
            post_event(EvDivePrepComplete());
        }
        else
        {
            glog.is_debug2() && glog << "Waiting for DivePrep to be completed" << std::endl;
        }
    }

    void motor_stopped(const EvMotorStopped& ev)
    {
        // while station keeping the motor stops whenever the bot is inside the inner radius
        if (ev.is_motor_stopped && !checking_motor_temperature_)
        {
            glog.is_debug2() && glog << "DivePrep::motor_stopped Motor is stopped!"
                                     << "\npost_event(EvDivePrepComplete());" << std::endl;
            post_event(EvDivePrepComplete());
        }
    }

    // the ends of jaiabot_health's thermistor table (-39 F and 351 F): readings clamp there
    // when the thermistor or its harness is open or shorted
    static bool is_thermistor_fault(double celsius) { return celsius <= -39 || celsius >= 177; }

    using reactions = boost::mpl::list<
        boost::statechart::in_state_reaction<EvLoop, DivePrep, &DivePrep::loop>,
        boost::statechart::transition<EvDivePrepComplete, PoweredDescent>,
        boost::statechart::in_state_reaction<EvMotorStopped, DivePrep, &DivePrep::motor_stopped>>;

  private:
    void start_prep()
    {
        this->machine().set_setpoint_type(protobuf::SETPOINT_STOP);
        context<Dive>().start_sampling();

        dive_prep_timeout_ =
            goby::time::SteadyClock::now() + std::chrono::seconds(cfg().dive_prep_timeout());

        if (cfg().camera_available() && cfg().has_start_camera_command())
        {
            auto start_camera_command = cfg().start_camera_command();
            time_t timestamp;
            time(&timestamp);
            start_camera_command.set_datetime(ctime(&timestamp));
            glog.is_debug1() && glog << "Setting datetime: " << start_camera_command.datetime()
                                     << std::endl;
            interprocess().publish<jaiabot::groups::camera>(start_camera_command);
        }
    }

    void start_motor_temperature_check()
    {
        checking_motor_temperature_ = true;
        check_start_ = goby::time::SteadyClock::now();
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
        station_keeping_ = true;
    }

    void stop_station_keeping()
    {
        if (!station_keeping_)
            return;
        IvPBehaviorUpdate update;
        update.mutable_stationkeep()->set_active(false);
        this->interprocess().template publish<groups::mission_ivp_behavior_update>(update);
        station_keeping_ = false;
    }

    void check_motor_temperature()
    {
        const auto& check = this->machine().motor_temperature_check();
        auto now = goby::time::SteadyClock::now();

        if (now - check_start_ >= std::chrono::seconds(check.max_station_keep_time()))
        {
            glog.is_warn() && glog << "Motor temperature check timed out after "
                                   << check.max_station_keep_time() << " s"
                                   << (motor_hot_ ? " with the motor still hot" : "") << ", diving"
                                   << std::endl;
            finish_motor_temperature_check(motor_hot_);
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
                finish_motor_temperature_check();
            }
            return;
        }

        if (is_thermistor_fault(*temperature))
        {
            // jaiabot_health reports WARNING__MOTOR_THERMISTOR_FAULT
            glog.is_warn() && glog << "Motor temperature " << *temperature
                                   << " C is a thermistor fault reading, diving" << std::endl;
            finish_motor_temperature_check();
            return;
        }

        if (!motor_hot_ && *temperature < check.hot_temperature())
        {
            glog.is_debug1() && glog << "Motor temperature " << *temperature << " C, diving"
                                     << std::endl;
            finish_motor_temperature_check();
            return;
        }

        if (!motor_hot_)
        {
            motor_hot_ = true;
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
            finish_motor_temperature_check();
        }
    }

    void finish_motor_temperature_check(bool motor_temperature_high = false)
    {
        this->machine().erase_warning(protobuf::WARNING__VEHICLE__MOTOR_TEMPERATURE_HIGH);
        context<Dive>().dive_packet().set_motor_temperature_high(motor_temperature_high);
        checking_motor_temperature_ = false;
        stop_station_keeping();
        start_prep();
    }

    goby::time::MicroTime start_time_{goby::time::SystemClock::now<goby::time::MicroTime>()};
    goby::time::MicroTime duration_{0 * boost::units::si::seconds};
    // determines when to transition into powered descent
    goby::time::SteadyClock::time_point dive_prep_timeout_{goby::time::SteadyClock::now()};
    // keep check of current bot angle for pitch
    int pitch_angle_check_incr_{0};
    goby::time::MicroTime last_pitch_dive_time_{
        goby::time::SystemClock::now<goby::time::MicroTime>()};

    bool checking_motor_temperature_{false};
    bool station_keeping_{false};
    bool motor_hot_{false};
    goby::time::SteadyClock::time_point check_start_;
    const std::chrono::seconds no_readings_timeout_{5};
};
#endif
