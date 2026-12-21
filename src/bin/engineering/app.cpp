// Copyright 2022:
//   JaiaRobotics LLC
// File authors:
//   Toby Schneider <toby@gobysoft.org>
//   Ed Sanville <edsanville@gmail.com>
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

#include <goby/middleware/marshalling/protobuf.h>
#include <google/protobuf/text_format.h>
// this space intentionally left blank
#include <fstream>
#include <goby/zeromq/application/single_thread.h>

#include "config.pb.h"
#include "jaiabot/groups.h"
#include "jaiabot/intervehicle.h"
#include "jaiabot/messages/comms.pb.h"
#include "jaiabot/messages/engineering.pb.h"
#include "jaiabot/messages/imu.pb.h"
#include "jaiabot/messages/pam.pb.h"
#include "jaiabot/utils/dive_throttle_bounds.h"

using goby::glog;
namespace si = boost::units::si;
using ApplicationBase = goby::zeromq::SingleThreadApplication<jaiabot::config::JaiabotEngineering>;

namespace jaiabot
{
namespace apps
{
namespace groups
{
std::unique_ptr<goby::middleware::DynamicGroup> engineering_command_this_bot;
}

class JaiabotEngineering : public ApplicationBase
{
  public:
    JaiabotEngineering();
    ~JaiabotEngineering();

  private:
    void loop() override;

    void handle_engineering_command(const jaiabot::protobuf::Engineering& command);
    void handle_bounds_change(const jaiabot::protobuf::Bounds& new_bounds);
    void intervehicle_subscribe(const jaiabot::protobuf::IntervehicleSubscribeRequest& req);

    // Engineering state to be published over intervehicle on a regular basis
    jaiabot::protobuf::Engineering latest_engineering;

    goby::middleware::protobuf::TransporterConfig latest_command_sub_cfg_;

    bool queried_for_status_{false};

    // Store previous commands time to ensure commands ignore duplicates
    std::set<uint64_t> prev_command_times_;
    // only store up to the last N previous command times to avoid
    // large memory usage
    constexpr static std::size_t command_history_max_count_{100};
};
} // namespace apps
} // namespace jaiabot

int main(int argc, char* argv[])
{
    return goby::run<jaiabot::apps::JaiabotEngineering>(
        goby::middleware::ProtobufConfigurator<jaiabot::config::JaiabotEngineering>(argc, argv));
}

jaiabot::apps::JaiabotEngineering::JaiabotEngineering() : ApplicationBase(0.5 * si::hertz)
{
    // create a specific dynamic group for this bot's ID so we only subscribe to our own commands
    groups::engineering_command_this_bot.reset(new goby::middleware::DynamicGroup(
        jaiabot::intervehicle::engineering_command_group(cfg().bot_id())));

    latest_engineering.set_bot_id(cfg().bot_id());

    // Subscribe to app status updates
    {
        // jaiabot_pid_control
        interprocess()
            .subscribe<jaiabot::groups::engineering_status, jaiabot::protobuf::PIDControl>(
                [this](const jaiabot::protobuf::PIDControl& pid_control)
                { latest_engineering.mutable_pid_control()->CopyFrom(pid_control); });

        // Subscribe to Arduino driver bounds changes, so they show up in the engineering_status messages.
        // A change carries only the fields that changed, so it must not replace the others
        interprocess().subscribe<jaiabot::groups::engineering_status>(
            [this](const jaiabot::protobuf::Bounds& bounds)
            { latest_engineering.mutable_bounds()->MergeFrom(bounds); });

        // Subscribe to PAM driver data changes, so they show up in the engineering_status messages
        interprocess().subscribe<jaiabot::groups::pam>(
            [this](const jaiabot::protobuf::PamData& pam_data)
            { latest_engineering.mutable_pam()->set_pam_state(pam_data.pam_state()); });

        interprocess().subscribe<jaiabot::groups::engineering_status>(
            [this](const jaiabot::protobuf::Engineering& engineering_status)
            {
                if (engineering_status.has_bot_status_rate())
                {
                    latest_engineering.set_bot_status_rate(engineering_status.bot_status_rate());
                }
                if (engineering_status.has_gps_requirements())
                {
                    if (engineering_status.gps_requirements().has_transit_hdop_req())
                    {
                        latest_engineering.mutable_gps_requirements()->set_transit_hdop_req(
                            engineering_status.gps_requirements().transit_hdop_req());
                    }
                    if (engineering_status.gps_requirements().has_transit_pdop_req())
                    {
                        latest_engineering.mutable_gps_requirements()->set_transit_pdop_req(
                            engineering_status.gps_requirements().transit_pdop_req());
                    }
                    if (engineering_status.gps_requirements().has_after_dive_hdop_req())
                    {
                        latest_engineering.mutable_gps_requirements()->set_after_dive_hdop_req(
                            engineering_status.gps_requirements().after_dive_hdop_req());
                    }
                    if (engineering_status.gps_requirements().has_after_dive_pdop_req())
                    {
                        latest_engineering.mutable_gps_requirements()->set_after_dive_pdop_req(
                            engineering_status.gps_requirements().after_dive_pdop_req());
                    }
                    if (engineering_status.gps_requirements().has_transit_gps_fix_checks())
                    {
                        latest_engineering.mutable_gps_requirements()->set_transit_gps_fix_checks(
                            engineering_status.gps_requirements().transit_gps_fix_checks());
                    }
                    if (engineering_status.gps_requirements().has_transit_gps_degraded_fix_checks())
                    {
                        latest_engineering.mutable_gps_requirements()
                            ->set_transit_gps_degraded_fix_checks(
                                engineering_status.gps_requirements()
                                    .transit_gps_degraded_fix_checks());
                    }
                    if (engineering_status.gps_requirements().has_after_dive_gps_fix_checks())
                    {
                        latest_engineering.mutable_gps_requirements()
                            ->set_after_dive_gps_fix_checks(
                                engineering_status.gps_requirements().after_dive_gps_fix_checks());
                    }
                }
                if (engineering_status.has_rf_disable_options())
                {
                    if (engineering_status.rf_disable_options().has_rf_disable())
                    {
                        latest_engineering.mutable_rf_disable_options()->set_rf_disable(
                            engineering_status.rf_disable_options().rf_disable());
                    }

                    if (engineering_status.rf_disable_options().has_rf_disable_timeout_mins())
                    {
                        latest_engineering.mutable_rf_disable_options()
                            ->set_rf_disable_timeout_mins(
                                engineering_status.rf_disable_options().rf_disable_timeout_mins());
                    }
                }

                if (engineering_status.has_query_bot_status())
                {
                    latest_engineering.set_query_bot_status(engineering_status.query_bot_status());
                }

                if (engineering_status.has_bottom_depth_safety_params())
                {
                    if (engineering_status.bottom_depth_safety_params().has_constant_heading())
                    {
                        latest_engineering.mutable_bottom_depth_safety_params()
                            ->set_constant_heading(
                                engineering_status.bottom_depth_safety_params().constant_heading());
                    }
                    if (engineering_status.bottom_depth_safety_params()
                            .has_constant_heading_speed())
                    {
                        latest_engineering.mutable_bottom_depth_safety_params()
                            ->set_constant_heading_speed(
                                engineering_status.bottom_depth_safety_params()
                                    .constant_heading_speed());
                    }
                    if (engineering_status.bottom_depth_safety_params().has_constant_heading_time())
                    {
                        latest_engineering.mutable_bottom_depth_safety_params()
                            ->set_constant_heading_time(
                                engineering_status.bottom_depth_safety_params()
                                    .constant_heading_time());
                    }
                    if (engineering_status.bottom_depth_safety_params().has_safety_depth())
                    {
                        latest_engineering.mutable_bottom_depth_safety_params()->set_safety_depth(
                            engineering_status.bottom_depth_safety_params().safety_depth());
                    }
                }

                if (engineering_status.has_motor_temperature_check())
                {
                    *latest_engineering.mutable_motor_temperature_check() =
                        engineering_status.motor_temperature_check();
                }
            });
    }

    // subscribe for commands when we get a request to subscribe (from jaiabot_comms_manager)
    interprocess().subscribe<jaiabot::groups::intervehicle_subscribe_request>(
        [this](const jaiabot::protobuf::IntervehicleSubscribeRequest& req)
        { intervehicle_subscribe(req); });
}

void jaiabot::apps::JaiabotEngineering::intervehicle_subscribe(
    const jaiabot::protobuf::IntervehicleSubscribeRequest& req)
{
    int hub_modem_id = jaiabot::comms::hub_modem_id(cfg().subnet_mask(), req.link());

    glog.is_verbose() && glog << "Subscribing for Engineering commands from hub on link: "
                              << jaiabot::protobuf::Link_Name(req.link()) << std::endl;

    // Intervehicle subscribe for commands from engineering
    auto on_command_subscribed =
        [this](const goby::middleware::intervehicle::protobuf::Subscription& sub,
               const goby::middleware::intervehicle::protobuf::AckData& ack)
    {
        glog.is_debug1() && glog << "Received acknowledgment:\n\t" << ack.ShortDebugString()
                                 << "\nfor subscription:\n\t" << sub.ShortDebugString()
                                 << std::endl;
    };

    // use vehicle ID as group for command
    auto hub_command_subscriber_group_func =
        [](const jaiabot::protobuf::Engineering& command) -> goby::middleware::Group
    {
        return goby::middleware::Group(
            jaiabot::intervehicle::engineering_command_group(command.bot_id()).numeric());
    };

    latest_command_sub_cfg_ = cfg().command_sub_cfg();

    // set command publisher to the hub that triggered this subscribe
    latest_command_sub_cfg_.mutable_intervehicle()->clear_publisher_id();
    latest_command_sub_cfg_.mutable_intervehicle()->add_publisher_id(hub_modem_id);

    auto hub_command_set_link_data =
        [this](jaiabot::protobuf::Engineering& msg,
               const goby::middleware::intervehicle::protobuf::Header& header)
    { jaiabot::comms::set_link_type(msg, header.src(), cfg().subnet_mask()); };

    goby::middleware::Subscriber<jaiabot::protobuf::Engineering> command_subscriber{
        latest_command_sub_cfg_,
        hub_command_subscriber_group_func,
        on_command_subscribed,
        {/*expire func*/},
        hub_command_set_link_data};

    intervehicle().subscribe_dynamic<jaiabot::protobuf::Engineering>(
        [this](const jaiabot::protobuf::Engineering& command)
        {
            glog.is_debug1() &&
                glog << "Received Engineering Command: " << command.ShortDebugString() << std::endl;

            // Make sure the command is not a repeat
            // If it is, then we should not handle the command and exit
            if (prev_command_times_.count(command.time()))
            {
                glog.is_debug1() && glog << "Repeat command received! Ignoring..." << std::endl;
                return;
            }

            // Keep track of the previous command times to avoid duplicates
            // (typically from multiple links)
            // if our buffer overflows, remove the smallest (oldest) timestamp
            while (prev_command_times_.size() >= command_history_max_count_)
                prev_command_times_.erase(prev_command_times_.begin());
            prev_command_times_.insert(command.time());

            handle_engineering_command(command);
        },
        *groups::engineering_command_this_bot, command_subscriber);
}

jaiabot::apps::JaiabotEngineering::~JaiabotEngineering()
{
    // unsubscribe for commands
    {
        auto on_command_unsubscribed =
            [this](const goby::middleware::intervehicle::protobuf::Subscription& sub,
                   const goby::middleware::intervehicle::protobuf::AckData& ack)
        {
            glog.is_debug1() && glog << "Received acknowledgment:\n\t" << ack.ShortDebugString()
                                     << "\nfor subscription:\n\t" << sub.ShortDebugString()
                                     << std::endl;
        };
        goby::middleware::Subscriber<jaiabot::protobuf::Engineering> command_subscriber{
            latest_command_sub_cfg_, on_command_unsubscribed};

        intervehicle().unsubscribe_dynamic<jaiabot::protobuf::Engineering>(
            *groups::engineering_command_this_bot, command_subscriber);
    }
}

void jaiabot::apps::JaiabotEngineering::loop()
{
    // DCCL uses the real system clock to encode time, so "unwarp" the time first
    auto unwarped_time = goby::time::convert<goby::time::MicroTime>(
        goby::time::SystemClock::unwarp(goby::time::SystemClock::now()));

    latest_engineering.set_time_with_units(unwarped_time);

    // Publish our latest engineering_status message, that has been gathered up from other apps
    if (latest_engineering.IsInitialized() && queried_for_status_)
    {
        queried_for_status_ = false;
        glog.is_debug1() && glog << "Publishing latest_engineering over intervehicle(): "
                                 << latest_engineering.ShortDebugString() << std::endl;
        intervehicle().publish<jaiabot::groups::engineering_status>(
            latest_engineering, intervehicle::default_publisher<protobuf::Engineering>);
    }
}

void jaiabot::apps::JaiabotEngineering::handle_engineering_command(
    const jaiabot::protobuf::Engineering& received_command)
{
    auto command = received_command;

    // jaiabot_pid_control refuses this throttle, so it must not be saved or reported as in use
    if (command.has_bounds() &&
        !jaiabot::utils::DiveThrottleBounds::clear_unusable_zero_net_buoyancy(
            *command.mutable_bounds()))
    {
        glog.is_warn() && glog << "Ignoring throttle_zero_net_buoyancy = "
                               << received_command.bounds().motor().throttle_zero_net_buoyancy()
                               << ", which jaiabot_pid_control cannot use" << std::endl;
    }

    if (command.query_engineering_status())
    {
        queried_for_status_ = command.query_engineering_status();
    }
    else if (command.has_imu_cal())
    {
        if (command.imu_cal().run_cal())
        {
            protobuf::IMUCommand imu_command;
            imu_command.set_type(protobuf::IMUCommand::START_CALIBRATION);
            interprocess().publish<jaiabot::groups::imu>(imu_command);
        }
    }
    else if (command.has_pam())
    {
        protobuf::PamCommand pam_command;
        if (command.pam().start_pam())
        {
            pam_command.set_type(protobuf::PamCommand::CMD_START);
            interprocess().publish<jaiabot::groups::pam>(pam_command);
        }
        else if (command.pam().stop_pam())
        {
            pam_command.set_type(protobuf::PamCommand::CMD_STOP);
            interprocess().publish<jaiabot::groups::pam>(pam_command);
        }
    }

    if (command.has_bounds())
    {
        handle_bounds_change(command.bounds());
    }

    // Republish the command on interprocess, so it gets logged, and apps can respond to the commands
    interprocess().publish<jaiabot::groups::engineering_command>(command);
}

/**
 * @brief Handles bounds submitted via an Engineering command
 * 
 * @param new_bounds - The new submitted bounds message, which will be merged with the existing message (from /etc/jaiabot/bounds.pb.cfg)
 *
 */
void jaiabot::apps::JaiabotEngineering::handle_bounds_change(
    const jaiabot::protobuf::Bounds& new_bounds)
{
    glog.is_debug1() && glog << "Bounds changed: " << new_bounds.ShortDebugString() << std::endl;

    auto existing_bounds = jaiabot::protobuf::Bounds();

    // Read existing bounds, if present
    auto existing_bounds_file = std::ifstream("/etc/jaiabot/bounds.pb.cfg");

    if (existing_bounds_file.fail())
    {
        glog.is_warn() && glog << "Couldn't open file: /etc/jaiabot/bounds.pb.cfg" << std::endl;
    }
    else
    {
        std::stringstream existing_bounds_stringstream;
        existing_bounds_stringstream << existing_bounds_file.rdbuf();

        if (!google::protobuf::TextFormat::ParseFromString(existing_bounds_stringstream.str(),
                                                           &existing_bounds))
        {
            glog.is_warn() && glog << "Couldn't parse existing file: /etc/jaiabot/bounds.pb.cfg"
                                   << std::endl;
        }
    }

    // Merge new bounds
    auto bounds = jaiabot::protobuf::Bounds();
    bounds.CopyFrom(existing_bounds);
    bounds.MergeFrom(new_bounds);

    // Write the bounds configuration file
    auto bounds_file = std::ofstream("/etc/jaiabot/bounds.pb.cfg");
    bounds_file << bounds.DebugString();
    bounds_file.close();
}
