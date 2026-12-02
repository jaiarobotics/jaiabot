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
struct StopForDescent;
#else
struct StopForDescent : boost::statechart::state<StopForDescent, DivePrep>,
                        AppMethodsAccess<StopForDescent>
{
    using StateBase = boost::statechart::state<StopForDescent, DivePrep>;

    StopForDescent(typename StateBase::my_context c) : StateBase(c)
    {
        this->machine().set_setpoint_type(protobuf::SETPOINT_STOP);
        context<Dive>().start_sampling();
        timeout_ = goby::time::SteadyClock::now() + std::chrono::seconds(cfg().dive_prep_timeout());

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

        // a stopped Arduino only reports about once a second, so don't wait for the next report
        if (this->machine().motor_stopped())
            post_event(EvDivePrepComplete());
        else
            loop(EvLoop());
    }

    void loop(const EvLoop&)
    {
        context<DivePrep>().publish_stop_setpoint();

        if (goby::time::SteadyClock::now() >= timeout_)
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
        if (ev.is_motor_stopped)
        {
            glog.is_debug2() && glog << "StopForDescent::motor_stopped Motor is stopped!"
                                     << "\npost_event(EvDivePrepComplete());" << std::endl;
            post_event(EvDivePrepComplete());
        }
    }

    using reactions = boost::mpl::list<
        boost::statechart::in_state_reaction<EvLoop, StopForDescent, &StopForDescent::loop>,
        boost::statechart::in_state_reaction<EvMotorStopped, StopForDescent,
                                             &StopForDescent::motor_stopped>>;

  private:
    goby::time::SteadyClock::time_point timeout_;
};
#endif
