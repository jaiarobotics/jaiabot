#define BOOST_TEST_MODULE jaiabot_test_data_offload_pull_trigger
#include <boost/test/included/unit_test.hpp>

#include "jaiabot/data_offload/pull_trigger.h"

namespace jaiabot
{
namespace data_offload
{
using namespace std::chrono_literals;
using Hubs = google::protobuf::RepeatedPtrField<protobuf::DataOffloadHub>;

constexpr int this_hub = 1;
constexpr int other_hub = 2;
constexpr int bot = 3;
constexpr bool busy = true;
constexpr bool idle = false;

Hubs hubs(std::initializer_list<std::pair<int, protobuf::DataOffloadHub::Result>> entries)
{
    Hubs field;
    for (const auto& [hub_id, result] : entries)
    {
        auto* hub = field.Add();
        hub->set_hub_id(hub_id);
        hub->set_result(result);
    }
    return field;
}

const auto pending = protobuf::DataOffloadHub::PENDING;
const auto succeeded = protobuf::DataOffloadHub::SUCCEEDED;

struct Fixture
{
    PullTrigger trigger{this_hub, 60s};
    PullTrigger::Clock::time_point now{PullTrigger::Clock::now()};
    bool reachable{false};

    bool status(const Hubs& field, bool is_busy = idle)
    {
        return trigger.on_status(bot, field, reachable, is_busy, now);
    }
};

BOOST_FIXTURE_TEST_SUITE(pull_trigger_tests, Fixture)

BOOST_AUTO_TEST_CASE(pulls_when_the_bot_lists_this_hub_as_pending_and_is_reachable)
{
    reachable = true;
    BOOST_CHECK(status(hubs({{this_hub, pending}})));
}

BOOST_AUTO_TEST_CASE(a_hub_that_did_not_command_does_nothing)
{
    reachable = true;
    BOOST_CHECK(!status(hubs({})));
    BOOST_CHECK(!status(hubs({{other_hub, pending}})));
    BOOST_CHECK(trigger.waiting_to_reach().empty());
}

BOOST_AUTO_TEST_CASE(a_hub_that_has_reported_does_nothing)
{
    reachable = true;
    BOOST_CHECK(!status(hubs({{this_hub, succeeded}, {other_hub, pending}})));
}

BOOST_AUTO_TEST_CASE(waits_until_it_can_reach_the_bot)
{
    BOOST_CHECK(!status(hubs({{this_hub, pending}})));
    BOOST_CHECK(trigger.waiting_to_reach().count(bot));

    now += 5s;
    reachable = true;
    BOOST_CHECK(status(hubs({{this_hub, pending}})));
    BOOST_CHECK(trigger.waiting_to_reach().empty());
}

BOOST_AUTO_TEST_CASE(reaching_a_waiting_bot_pulls_without_waiting_for_its_next_status)
{
    BOOST_CHECK(!status(hubs({{this_hub, pending}})));
    BOOST_CHECK(!trigger.on_reachable(bot, busy));
    BOOST_CHECK(trigger.on_reachable(bot, idle));
    BOOST_CHECK(trigger.waiting_to_reach().empty());

    // once only
    BOOST_CHECK(!trigger.on_reachable(bot, idle));
}

BOOST_AUTO_TEST_CASE(reaching_a_bot_that_is_not_waiting_does_nothing)
{
    BOOST_CHECK(!trigger.on_reachable(bot, idle));
    BOOST_CHECK(!status(hubs({{other_hub, pending}})));
    BOOST_CHECK(!trigger.on_reachable(bot, idle));
}

BOOST_AUTO_TEST_CASE(a_bot_that_stops_listing_this_hub_is_no_longer_waiting)
{
    BOOST_CHECK(!status(hubs({{this_hub, pending}})));
    BOOST_CHECK(!status(hubs({{this_hub, succeeded}})));
    BOOST_CHECK(trigger.waiting_to_reach().empty());
    BOOST_CHECK(!trigger.on_reachable(bot, idle));
}

BOOST_AUTO_TEST_CASE(does_not_queue_twice)
{
    reachable = true;
    BOOST_CHECK(!status(hubs({{this_hub, pending}}), busy));
}

BOOST_AUTO_TEST_CASE(waits_for_the_bot_to_take_its_result_before_pulling_again)
{
    reachable = true;
    trigger.reported(bot, now);
    now += 5s;
    BOOST_CHECK(!status(hubs({{this_hub, pending}})));

    // the result was lost: pull again, which sends a new one
    now += 60s;
    BOOST_CHECK(status(hubs({{this_hub, pending}})));
}

BOOST_AUTO_TEST_CASE(a_retry_after_the_bot_took_the_result_pulls_at_once)
{
    reachable = true;
    trigger.reported(bot, now);
    now += 1s;
    BOOST_CHECK(!status(hubs({{this_hub, protobuf::DataOffloadHub::FAILED}})));
    now += 1s;
    BOOST_CHECK(status(hubs({{this_hub, pending}})));
}

BOOST_AUTO_TEST_CASE(waiting_for_another_hub_lasts_until_this_hub_reports_or_is_released)
{
    trigger.lock_busy(bot);
    BOOST_CHECK(trigger.waiting_for_other_hub().count(bot));
    reachable = true;
    BOOST_CHECK(status(hubs({{this_hub, pending}})));
    BOOST_CHECK(trigger.waiting_for_other_hub().count(bot));

    trigger.reported(bot, now);
    BOOST_CHECK(trigger.waiting_for_other_hub().empty());

    trigger.lock_busy(bot);
    BOOST_CHECK(!status(hubs({})));
    BOOST_CHECK(trigger.waiting_for_other_hub().empty());
}

BOOST_AUTO_TEST_SUITE_END()

} // namespace data_offload
} // namespace jaiabot
