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
constexpr bool always_reachable = true;
constexpr bool over_wifi_only = false;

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
    PullTrigger trigger{this_hub, 10s, 60s};
    PullTrigger::Clock::time_point now{PullTrigger::Clock::now()};

    bool status(const Hubs& field, bool is_busy = idle, bool reachable = over_wifi_only)
    {
        return trigger.on_status(bot, field, reachable, is_busy, now);
    }
};

BOOST_FIXTURE_TEST_SUITE(pull_trigger_tests, Fixture)

BOOST_AUTO_TEST_CASE(pulls_when_the_bot_lists_this_hub_as_pending_and_is_on_wifi)
{
    trigger.heard_on_wifi(bot, now);
    BOOST_CHECK(status(hubs({{this_hub, pending}})));
}

BOOST_AUTO_TEST_CASE(a_hub_that_did_not_command_does_nothing)
{
    trigger.heard_on_wifi(bot, now);
    BOOST_CHECK(!status(hubs({})));
    BOOST_CHECK(!status(hubs({{other_hub, pending}})));
    BOOST_CHECK(trigger.waiting_for_wifi().empty());
}

BOOST_AUTO_TEST_CASE(a_hub_that_has_reported_does_nothing)
{
    trigger.heard_on_wifi(bot, now);
    BOOST_CHECK(!status(hubs({{this_hub, succeeded}, {other_hub, pending}})));
}

BOOST_AUTO_TEST_CASE(waits_for_wifi_when_heard_only_by_other_links_or_relayed)
{
    BOOST_CHECK(!status(hubs({{this_hub, pending}})));
    BOOST_CHECK(trigger.waiting_for_wifi().count(bot));

    now += 5s;
    trigger.heard_on_wifi(bot, now);
    BOOST_CHECK(status(hubs({{this_hub, pending}})));
    BOOST_CHECK(trigger.waiting_for_wifi().empty());
}

BOOST_AUTO_TEST_CASE(wifi_heard_too_long_ago_does_not_count)
{
    trigger.heard_on_wifi(bot, now);
    now += 11s;
    BOOST_CHECK(!status(hubs({{this_hub, pending}})));
    BOOST_CHECK(trigger.waiting_for_wifi().count(bot));
}

BOOST_AUTO_TEST_CASE(simulation_on_one_machine_needs_no_wifi)
{
    BOOST_CHECK(status(hubs({{this_hub, pending}}), idle, always_reachable));
}

BOOST_AUTO_TEST_CASE(does_not_queue_twice)
{
    trigger.heard_on_wifi(bot, now);
    BOOST_CHECK(!status(hubs({{this_hub, pending}}), busy));
}

BOOST_AUTO_TEST_CASE(waits_for_the_bot_to_take_its_result_before_pulling_again)
{
    trigger.heard_on_wifi(bot, now);
    trigger.reported(bot, now);
    now += 5s;
    trigger.heard_on_wifi(bot, now);
    BOOST_CHECK(!status(hubs({{this_hub, pending}})));

    // the result was lost: pull again, which sends a new one
    now += 60s;
    trigger.heard_on_wifi(bot, now);
    BOOST_CHECK(status(hubs({{this_hub, pending}})));
}

BOOST_AUTO_TEST_CASE(a_retry_after_the_bot_took_the_result_pulls_at_once)
{
    trigger.heard_on_wifi(bot, now);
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
    trigger.heard_on_wifi(bot, now);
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
