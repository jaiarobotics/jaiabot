#define BOOST_TEST_MODULE jaiabot_test_hub_latest_status_times
#include <boost/test/included/unit_test.hpp>

#include "jaiabot/hub/latest_status_times.h"

namespace jaiabot
{
namespace hub
{
constexpr std::uint64_t status_time = 1794410386000000;
constexpr std::uint64_t one_second = 1000000;
constexpr int bot_id = 3;
constexpr bool relayed = true;
constexpr bool heard_directly = false;

struct Fixture
{
    LatestStatusTimes times{std::chrono::seconds(60)};
};

BOOST_FIXTURE_TEST_SUITE(latest_status_times_tests, Fixture)

BOOST_AUTO_TEST_CASE(newer_statuses_are_accepted)
{
    BOOST_CHECK(times.accept(bot_id, status_time, heard_directly));
    BOOST_CHECK(times.accept(bot_id, status_time + one_second, relayed));
    BOOST_CHECK(times.accept(bot_id, status_time + 2 * one_second, heard_directly));
}

BOOST_AUTO_TEST_CASE(a_relayed_status_older_than_the_newest_is_dropped)
{
    BOOST_CHECK(times.accept(bot_id, status_time, relayed));
    BOOST_CHECK(!times.accept(bot_id, status_time - one_second, relayed));
    BOOST_CHECK(!times.accept(bot_id, status_time - 60 * one_second, relayed));
}

BOOST_AUTO_TEST_CASE(an_older_status_heard_directly_is_accepted_and_keeps_the_newest)
{
    BOOST_CHECK(times.accept(bot_id, status_time, heard_directly));
    BOOST_CHECK(times.accept(bot_id, status_time - 10 * one_second, heard_directly));
    BOOST_CHECK(!times.accept(bot_id, status_time - 5 * one_second, relayed));
}

BOOST_AUTO_TEST_CASE(a_status_further_back_than_relaying_can_delay_restarts_the_clock)
{
    BOOST_CHECK(times.accept(bot_id, status_time, relayed));

    const std::uint64_t after_clock_went_back = status_time - 3600 * one_second;
    BOOST_CHECK(times.accept(bot_id, after_clock_went_back, relayed));
    BOOST_CHECK(times.accept(bot_id, after_clock_went_back + one_second, relayed));
    BOOST_CHECK(!times.accept(bot_id, after_clock_went_back, relayed));
}

BOOST_AUTO_TEST_CASE(each_sender_has_its_own_newest)
{
    BOOST_CHECK(times.accept(bot_id, status_time, relayed));
    BOOST_CHECK(times.accept(bot_id + 1, status_time - one_second, relayed));
}

BOOST_AUTO_TEST_SUITE_END()

} // namespace hub
} // namespace jaiabot
