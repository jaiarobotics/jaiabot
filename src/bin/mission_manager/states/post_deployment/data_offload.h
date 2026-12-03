// Copyright 2026:
//   JaiaRobotics LLC
// File authors:
//   Toby Schneider <toby@gobysoft.org>
//   Ed Sanville <edsanville@gmail.com>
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
struct DataOffload;
#else
struct DataOffload : boost::statechart::state<DataOffload, PostDeployment>,
                     Notify<DataOffload, protobuf::POST_DEPLOYMENT__DATA_OFFLOAD>
{
    using StateBase = boost::statechart::state<DataOffload, PostDeployment>;

    // PostDeployment::DataOffload
    DataOffload(typename StateBase::my_context c) : StateBase(c)
    {
        glog.is_verbose() && glog << "Stop Logging" << std::endl;
        goby::middleware::protobuf::LoggerRequest request;
        request.set_requested_state(goby::middleware::protobuf::LoggerRequest::STOP_LOGGING);
        request.set_close_log(true);
        interprocess().publish<goby::middleware::groups::logger_request>(request);

        if (cfg().data_offload_exclude() != config::MissionManager::TASKPACKET)
        {
            // Reset if recovered
            // If bot is activated again and more task packets
            // are received, then the bot will create a new file
            // to log them
            this->machine().set_create_task_packet_file(true);
        }

        // run preoffload script and then do nothing (actual offload handled by jaiabot_hub_manager)
        if (!this->machine().run_data_offload_script(
                MissionManagerStateMachine::DataOffloadScript::PRE_OFFLOAD))
        {
            glog.is_warn() && glog << "Pre offload command Failed" << std::endl;
            this->machine().insert_warning(WARNING__MISSION__DATA_PRE_OFFLOAD_FAILED);
            post_event(EvDataOffloadFailed());
        }
        else
        {
            glog.is_debug1() && glog << "Pre offload command Succeeded" << std::endl;
            this->machine().erase_warning(WARNING__MISSION__DATA_PRE_OFFLOAD_FAILED);
        }
    }

    ~DataOffload()
    {
        glog.is_verbose() && glog << "Start Logging" << std::endl;
        goby::middleware::protobuf::LoggerRequest request;
        request.set_requested_state(goby::middleware::protobuf::LoggerRequest::START_LOGGING);
        interprocess().publish<goby::middleware::groups::logger_request>(request);
    }

    using reactions = boost::mpl::list<boost::statechart::transition<EvDataOffloadComplete, Idle>,
                                       boost::statechart::transition<EvDataOffloadFailed, Failed>>;

};
#endif
