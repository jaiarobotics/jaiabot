#define BOOST_TEST_MODULE jaiabot_test_comms_hub2hub_messages
#include <boost/test/included/unit_test.hpp>

#include <chrono>

#include <dccl/codec.h>

#include "jaiabot/hub/command_comms_result.h"
#include "jaiabot/messages/jaia_dccl.pb.h"

namespace jaiabot
{
namespace protobuf
{
// DCCL's time codec decodes to the day nearest the current time
const std::uint64_t command_time = std::chrono::duration_cast<std::chrono::seconds>(
                                       std::chrono::system_clock::now().time_since_epoch())
                                       .count() *
                                   1000000;

Command make_mission_plan(int goals = 10)
{
    Command command;
    command.set_bot_id(1);
    command.set_time(command_time);
    command.set_type(Command::MISSION_PLAN);
    auto& plan = *command.mutable_plan();
    plan.set_start(MissionPlan::START_IMMEDIATELY);
    plan.set_movement(MissionPlan::TRANSIT);
    for (int i = 0; i < goals; ++i)
    {
        auto& location = *plan.add_goal()->mutable_location();
        location.set_lat(41.6624 + 0.0002 * i);
        location.set_lon(-71.2723);
    }
    return command;
}

struct StrictCodec
{
    StrictCodec()
    {
        // strict mode throws instead of silently truncating out-of-range values
        codec.set_strict(true);
        codec.load<Hub2HubCommand>();
        codec.load<Hub2HubActiveMission>();
        codec.load<Hub2HubActiveMissionSummary>();
        codec.load<Hub2HubStatus>();
        codec.load<Hub2HubTaskPacket>();
    }

    template <typename Message> Message round_trip(const Message& message)
    {
        std::string bytes;
        codec.encode(&bytes, message);
        Message decoded;
        codec.decode(bytes, &decoded);
        return decoded;
    }

    dccl::Codec codec;
};

const std::string longest_name(64, 'n');

BOOST_FIXTURE_TEST_SUITE(hub2hub_message_tests, StrictCodec)

BOOST_AUTO_TEST_CASE(relayed_command_carries_mission_name)
{
    Hub2HubCommand hub2hub_command;
    hub2hub_command.set_hub_id(1);
    hub2hub_command.set_time(command_time);
    *hub2hub_command.mutable_command_for_bot() = make_mission_plan();
    hub2hub_command.set_mission_name(longest_name);

    const auto received = round_trip(hub2hub_command);
    BOOST_CHECK_EQUAL(received.mission_name(), longest_name);
    BOOST_CHECK_EQUAL(received.command_for_bot().plan().goal_size(), 10);
}

BOOST_AUTO_TEST_CASE(active_mission_carries_command_and_name)
{
    Hub2HubActiveMission active_mission;
    active_mission.set_hub_id(2);
    *active_mission.mutable_command() = make_mission_plan();
    active_mission.set_command_time(command_time);
    active_mission.set_mission_name(longest_name);

    const auto received = round_trip(active_mission);
    BOOST_CHECK_EQUAL(received.hub_id(), 2);
    BOOST_CHECK_EQUAL(received.mission_name(), longest_name);
    BOOST_CHECK_EQUAL(received.command().time(), command_time);
    BOOST_CHECK_EQUAL(received.command().plan().goal_size(), 10);
}

BOOST_AUTO_TEST_CASE(active_mission_keeps_time_of_mission_days_old)
{
    const std::uint64_t days_old_time = command_time - 5ull * 24 * 60 * 60 * 1000000;
    Hub2HubActiveMission active_mission;
    active_mission.set_hub_id(2);
    *active_mission.mutable_command() = make_mission_plan();
    active_mission.mutable_command()->set_time(days_old_time);
    active_mission.set_command_time(days_old_time);

    const auto received = round_trip(active_mission);
    BOOST_CHECK_NE(received.command().time(), days_old_time);
    BOOST_CHECK_EQUAL(received.command_time(), days_old_time);
}

BOOST_AUTO_TEST_CASE(full_summary_keeps_times_of_missions_days_old)
{
    const std::uint64_t days_old_time = command_time - 5ull * 24 * 60 * 60 * 1000000;
    const int max_active_missions = Hub2HubActiveMissionSummary::descriptor()
                                        ->FindFieldByName("active_mission")
                                        ->options()
                                        .GetExtension(dccl::field)
                                        .max_repeat();
    Hub2HubActiveMissionSummary summary;
    summary.set_hub_id(2);
    for (int bot_id = 0; bot_id < max_active_missions; ++bot_id)
    {
        auto& active_mission = *summary.add_active_mission();
        active_mission.set_bot_id(bot_id);
        active_mission.set_command_time(days_old_time);
    }

    const auto received = round_trip(summary);
    BOOST_REQUIRE_EQUAL(received.active_mission_size(), max_active_missions);
    for (const auto& active_mission : received.active_mission())
        BOOST_CHECK_EQUAL(active_mission.command_time(), days_old_time);
}

BOOST_AUTO_TEST_CASE(mission_name_longer_than_limit_is_rejected)
{
    Hub2HubActiveMission active_mission;
    active_mission.set_hub_id(2);
    *active_mission.mutable_command() = make_mission_plan();
    active_mission.set_command_time(command_time);
    active_mission.set_mission_name(longest_name + "n");

    std::string bytes;
    BOOST_CHECK_THROW(codec.encode(&bytes, active_mission), dccl::OutOfRangeException);
}

BOOST_AUTO_TEST_CASE(command_result_for_other_hubs_fits_a_long_mission)
{
    CommandCommsResult result;
    result.set_result(CommandCommsResult::SUCCESS);
    result.set_link(LINK_WIFI);
    *result.mutable_orig_command() = make_mission_plan(25);

    Hub2HubCommand hub2hub_command;
    hub2hub_command.set_hub_id(1);
    hub2hub_command.set_time(command_time);
    *hub2hub_command.mutable_command_comms_result() = result;
    std::string bytes;
    BOOST_CHECK_THROW(codec.encode(&bytes, hub2hub_command), dccl::OutOfRangeException);

    *hub2hub_command.mutable_command_comms_result() = jaiabot::hub::result_for_other_hubs(result);
    const auto received = round_trip(hub2hub_command).command_comms_result();
    BOOST_CHECK_EQUAL(received.result(), CommandCommsResult::SUCCESS);
    BOOST_CHECK_EQUAL(received.orig_command().bot_id(), 1);
    BOOST_CHECK_EQUAL(received.orig_command().time(), command_time);
    BOOST_CHECK_EQUAL(received.orig_command().type(), Command::MISSION_PLAN);
    BOOST_CHECK(!received.orig_command().has_plan());
}

BOOST_AUTO_TEST_CASE(relayed_bot_status_keeps_its_link)
{
    Hub2HubStatus hub2hub_status;
    hub2hub_status.set_hub_id(1);
    hub2hub_status.set_time(command_time);
    hub2hub_status.set_bot_link(LINK_XBEE);
    hub2hub_status.mutable_bot_status()->set_bot_id(3);
    hub2hub_status.mutable_bot_status()->set_time(command_time);

    const auto received = round_trip(hub2hub_status);
    BOOST_CHECK_EQUAL(received.time(), command_time);
    BOOST_CHECK_EQUAL(received.bot_link(), LINK_XBEE);
    BOOST_CHECK_EQUAL(received.bot_status().bot_id(), 3);
    BOOST_CHECK_EQUAL(received.bot_status().time(), command_time);
}

BOOST_AUTO_TEST_CASE(relayed_hub_status_keeps_its_hub)
{
    Hub2HubStatus hub2hub_status;
    hub2hub_status.set_hub_id(2);
    hub2hub_status.set_time(command_time);
    auto& hub_status = *hub2hub_status.mutable_hub_status();
    hub_status.set_hub_id(2);
    hub_status.set_fleet_id(7);
    hub_status.set_time(command_time);

    const auto received = round_trip(hub2hub_status);
    BOOST_CHECK_EQUAL(received.hub_status().hub_id(), 2);
    BOOST_CHECK_EQUAL(received.hub_status().time(), command_time);
}

BOOST_AUTO_TEST_CASE(relayed_task_packet_keeps_its_link)
{
    Hub2HubTaskPacket hub2hub_task_packet;
    hub2hub_task_packet.set_hub_id(1);
    hub2hub_task_packet.set_time(command_time);
    hub2hub_task_packet.set_bot_link(LINK_IRIDIUM);
    auto& task_packet = *hub2hub_task_packet.mutable_task_packet();
    task_packet.set_bot_id(3);
    task_packet.set_start_time(command_time);
    task_packet.set_end_time(command_time + 60 * 1000000);
    task_packet.set_type(MissionTask::DIVE);

    const auto received = round_trip(hub2hub_task_packet);
    BOOST_CHECK_EQUAL(received.time(), command_time);
    BOOST_CHECK_EQUAL(received.bot_link(), LINK_IRIDIUM);
    BOOST_CHECK_EQUAL(received.task_packet().bot_id(), 3);
    BOOST_CHECK_EQUAL(received.task_packet().start_time(), command_time);
}

BOOST_AUTO_TEST_CASE(largest_relays_fit_their_max_bytes)
{
    for (const auto* descriptor : {Hub2HubCommand::descriptor(), Hub2HubStatus::descriptor(),
                                   Hub2HubTaskPacket::descriptor()})
    {
        BOOST_TEST_CONTEXT(descriptor->full_name())
        {
            BOOST_CHECK_LE(codec.max_size(descriptor),
                           descriptor->options().GetExtension(dccl::msg).max_bytes());
        }
    }
}

BOOST_AUTO_TEST_SUITE_END()

} // namespace protobuf
} // namespace jaiabot
