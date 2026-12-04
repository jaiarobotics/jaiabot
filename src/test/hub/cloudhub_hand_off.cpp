#define BOOST_TEST_MODULE jaiabot_test_hub_cloudhub_hand_off
#include <boost/test/included/unit_test.hpp>

#include "jaiabot/hub/cloudhub_hand_off.h"

namespace jaiabot
{
namespace hub
{
using std::chrono::milliseconds;
using std::chrono::seconds;

const CloudHubHandOff::Clock::time_point t0{std::chrono::hours(1000)};
constexpr int bot = 3;
constexpr int cloudhub = jaiabot::ip::cloudhub_id;

protobuf::HubStatus status(int hub_id, std::map<int, int> ages)
{
    protobuf::HubStatus status;
    status.set_hub_id(hub_id);
    status.set_fleet_id(1);
    status.set_time(0);
    for (const auto& [bot_id, age] : ages)
    {
        auto* reached = status.add_reached_bot();
        reached->set_bot_id(bot_id);
        reached->set_last_reached_age(age);
    }
    return status;
}

BOOST_AUTO_TEST_CASE(the_hub_that_reached_the_bot_most_recently_is_chosen)
{
    CloudHubHandOff hand_off;
    hand_off.on_hub_status(status(1, {{bot, 100}}), t0);
    hand_off.on_hub_status(status(2, {{bot, 10}}), t0);
    BOOST_CHECK_EQUAL(*hand_off.choose(bot), 2);
}

BOOST_AUTO_TEST_CASE(reach_counts_from_when_each_status_was_received)
{
    CloudHubHandOff hand_off;
    // hub 1 reached the bot at t0, hub 2 at t0 + 20 s
    hand_off.on_hub_status(status(1, {{bot, 0}}), t0);
    hand_off.on_hub_status(status(2, {{bot, 30}}), t0 + seconds(50));
    BOOST_CHECK_EQUAL(*hand_off.choose(bot), 2);

    // hub 1 reached it again at t0 + 21 s
    hand_off.on_hub_status(status(1, {{bot, 29}}), t0 + seconds(50));
    BOOST_CHECK_EQUAL(*hand_off.choose(bot), 1);
}

BOOST_AUTO_TEST_CASE(a_hub_that_reached_the_bot_long_ago_is_still_chosen)
{
    CloudHubHandOff hand_off;
    hand_off.on_hub_status(status(1, {{bot, 86400}}), t0);
    hand_off.on_hub_status(status(2, {{bot + 1, 0}}), t0 + std::chrono::hours(48));
    BOOST_CHECK_EQUAL(*hand_off.choose(bot), 1);
}

BOOST_AUTO_TEST_CASE(no_hub_is_chosen_when_none_has_reached_the_bot)
{
    CloudHubHandOff hand_off;
    BOOST_CHECK(!hand_off.choose(bot));
    hand_off.on_hub_status(status(1, {{bot + 1, 0}}), t0);
    hand_off.on_hub_status(status(2, {}), t0);
    BOOST_CHECK(!hand_off.choose(bot));
}

BOOST_AUTO_TEST_CASE(hubs_that_reached_the_bot_in_the_same_second_go_by_lowest_id)
{
    CloudHubHandOff hand_off;
    hand_off.on_hub_status(status(4, {{bot, 0}}), t0 + milliseconds(900));
    hand_off.on_hub_status(status(2, {{bot, 0}}), t0 + milliseconds(100));
    hand_off.on_hub_status(status(3, {{bot, 0}}), t0 + milliseconds(500));
    BOOST_CHECK_EQUAL(*hand_off.choose(bot), 2);
}

BOOST_AUTO_TEST_CASE(each_hub_s_latest_status_replaces_its_earlier_ones)
{
    CloudHubHandOff hand_off;
    hand_off.on_hub_status(status(1, {{bot, 0}}), t0);
    hand_off.on_hub_status(status(2, {{bot, 60}}), t0);
    BOOST_CHECK_EQUAL(*hand_off.choose(bot), 1);

    // hub 1 restarted, and hasn't reached the bot since
    hand_off.on_hub_status(status(1, {}), t0 + seconds(5));
    BOOST_CHECK_EQUAL(*hand_off.choose(bot), 2);
}

BOOST_AUTO_TEST_CASE(the_cloudhub_itself_is_never_chosen)
{
    CloudHubHandOff hand_off;
    hand_off.on_hub_status(status(cloudhub, {{bot, 0}}), t0);
    BOOST_CHECK(!hand_off.choose(bot));
}

BOOST_AUTO_TEST_CASE(the_latest_hand_off_for_each_bot_is_kept)
{
    CloudHubHandOff hand_off;
    hand_off.record(bot, 1, 100);
    hand_off.record(bot + 1, std::nullopt, 200);
    hand_off.record(bot, 2, 300);

    const auto& hand_offs = hand_off.hand_offs();
    BOOST_REQUIRE_EQUAL(hand_offs.size(), 2);
    BOOST_CHECK_EQUAL(*hand_offs.at(bot).hub_id, 2);
    BOOST_CHECK_EQUAL(hand_offs.at(bot).time, 300);
    BOOST_CHECK(!hand_offs.at(bot + 1).hub_id);
}

protobuf::Hub2HubCommand relayed(int from_hub, protobuf::Command::CommandType type,
                                 std::optional<int> from_hub_id)
{
    protobuf::Hub2HubCommand relayed;
    relayed.set_hub_id(from_hub);
    relayed.set_time(0);
    auto* command = relayed.mutable_command_for_bot();
    command->set_bot_id(bot);
    command->set_time(0);
    command->set_type(type);
    if (from_hub_id)
        command->set_from_hub_id(*from_hub_id);
    return relayed;
}

BOOST_AUTO_TEST_CASE(the_chosen_hub_recognises_the_cloudhub_s_offload_command)
{
    for (auto type : {protobuf::Command::RECOVERED, protobuf::Command::RETRY_DATA_OFFLOAD})
    {
        auto request = cloudhub_offload_request(relayed(cloudhub, type, 1), 1);
        BOOST_REQUIRE(request);
        BOOST_CHECK_EQUAL(request->bot_id, bot);
        BOOST_CHECK(request->chosen_here);
    }
}

BOOST_AUTO_TEST_CASE(another_hub_recognises_it_as_not_chosen)
{
    auto request = cloudhub_offload_request(relayed(cloudhub, protobuf::Command::RECOVERED, 1), 2);
    BOOST_REQUIRE(request);
    BOOST_CHECK_EQUAL(request->bot_id, bot);
    BOOST_CHECK(!request->chosen_here);
}

BOOST_AUTO_TEST_CASE(other_commands_are_not_cloudhub_offload_requests)
{
    // from a field hub's operator
    BOOST_CHECK(!cloudhub_offload_request(relayed(2, protobuf::Command::RECOVERED, 2), 1));
    // not an offload
    BOOST_CHECK(!cloudhub_offload_request(relayed(cloudhub, protobuf::Command::STOP, cloudhub), 1));
    // the CloudHub catches no one up
    BOOST_CHECK(
        !cloudhub_offload_request(relayed(cloudhub, protobuf::Command::RECOVERED, 1), cloudhub));

    protobuf::Hub2HubCommand result;
    result.set_hub_id(cloudhub);
    result.set_time(0);
    result.mutable_command_comms_result();
    BOOST_CHECK(!cloudhub_offload_request(result, 1));
}

} // namespace hub
} // namespace jaiabot
