#define BOOST_TEST_MODULE jaiabot_test_hub_bot_reachability
#include <boost/test/included/unit_test.hpp>

#include "jaiabot/hub/bot_reachability.h"

namespace jaiabot
{
namespace hub
{
using namespace std::chrono_literals;
using Reachability = BotReachability;
using Bots = std::vector<int>;

constexpr bool reached = true;
constexpr bool not_reached = false;

struct Fixture
{
    Reachability reach{Reachability::Config()};
    Reachability::Clock::time_point now{std::chrono::hours(1000)};

    Bots checks(const std::set<int>& work_waiting = {})
    {
        return reach.start_checks(now, work_waiting);
    }

    void check(int bot_id, bool result)
    {
        BOOST_REQUIRE(checks() == Bots{bot_id});
        reach.finished(bot_id, result, now);
    }
};

BOOST_FIXTURE_TEST_SUITE(bot_reachability_tests, Fixture)

BOOST_AUTO_TEST_CASE(an_unchecked_bot_is_not_reachable)
{
    reach.add_bot(1);
    BOOST_CHECK(!reach.reachable(1, now));
    BOOST_CHECK(!reach.reachable(2, now));
    BOOST_CHECK(reach.last_reached(now).empty());
}

BOOST_AUTO_TEST_CASE(a_new_bot_is_checked_at_once)
{
    reach.add_bot(1);
    reach.add_bot(2);
    BOOST_CHECK((checks() == Bots{1, 2}));
}

BOOST_AUTO_TEST_CASE(a_successful_check_makes_the_bot_reachable_until_it_goes_stale)
{
    reach.add_bot(1);
    check(1, reached);
    BOOST_CHECK(reach.reachable(1, now));

    now += 10s;
    BOOST_CHECK(reach.reachable(1, now));

    now += 1s;
    BOOST_CHECK(!reach.reachable(1, now));
}

BOOST_AUTO_TEST_CASE(last_reached_keeps_every_bot_ever_reached)
{
    reach.add_bot(1);
    reach.add_bot(2);
    BOOST_REQUIRE((checks() == Bots{1, 2}));
    reach.finished(1, reached, now);
    reach.finished(2, not_reached, now);

    now += 10s;
    BOOST_REQUIRE((checks() == Bots{1, 2}));
    reach.finished(1, not_reached, now);
    reach.finished(2, not_reached, now);

    now += 24h;
    auto ages = reach.last_reached(now);
    BOOST_CHECK_EQUAL(ages.size(), 1);
    BOOST_CHECK(ages.at(1) == 24h + 10s);
}

BOOST_AUTO_TEST_CASE(a_failed_check_leaves_an_earlier_success_to_go_stale)
{
    reach.add_bot(1);
    check(1, reached);
    now += 10s;
    check(1, not_reached);
    BOOST_CHECK(reach.reachable(1, now));
    now += 1s;
    BOOST_CHECK(!reach.reachable(1, now));
}

BOOST_AUTO_TEST_CASE(a_known_bot_is_checked_every_routine_interval)
{
    reach.add_bot(1);
    check(1, not_reached);

    now += 9s;
    BOOST_CHECK(checks().empty());
    now += 1s;
    check(1, reached);
    now += 9s;
    BOOST_CHECK(checks().empty());
    now += 1s;
    BOOST_CHECK(checks() == Bots{1});
}

BOOST_AUTO_TEST_CASE(a_check_in_progress_is_not_started_again)
{
    reach.add_bot(1);
    BOOST_REQUIRE(checks() == Bots{1});
    now += 30s;
    BOOST_CHECK(checks({1}).empty());
    reach.check_soon(1);
    BOOST_CHECK(checks().empty());

    reach.finished(1, not_reached, now);
    BOOST_CHECK(checks() == Bots{1});
}

BOOST_AUTO_TEST_CASE(a_bot_with_work_waiting_is_checked_often_until_reached)
{
    reach.add_bot(1);
    check(1, not_reached);

    now += 1s;
    BOOST_CHECK(checks({1}).empty());
    now += 1s;
    BOOST_REQUIRE(checks({1}) == Bots{1});
    reach.finished(1, reached, now);

    // reachable: back to the routine interval
    now += 2s;
    BOOST_CHECK(checks({1}).empty());
    now += 8s;
    BOOST_CHECK(checks({1}) == Bots{1});
}

BOOST_AUTO_TEST_CASE(work_waiting_on_an_unknown_bot_adds_it)
{
    BOOST_CHECK(checks({4}) == Bots{4});
    reach.finished(4, reached, now);
    BOOST_CHECK(reach.reachable(4, now));
}

BOOST_AUTO_TEST_CASE(check_soon_checks_an_unreachable_bot_once)
{
    reach.add_bot(1);
    check(1, not_reached);

    now += 2s;
    reach.check_soon(1);
    check(1, not_reached);

    now += 2s;
    BOOST_CHECK(checks().empty());
}

BOOST_AUTO_TEST_CASE(check_soon_waits_for_the_waiting_interval)
{
    reach.add_bot(1);
    check(1, not_reached);

    reach.check_soon(1);
    now += 1s;
    BOOST_CHECK(checks().empty());
    now += 1s;
    BOOST_CHECK(checks() == Bots{1});
}

BOOST_AUTO_TEST_CASE(check_soon_does_nothing_for_a_reachable_bot)
{
    Reachability::Config cfg;
    cfg.routine_interval = 60s;
    Reachability slow(cfg);
    slow.add_bot(1);
    BOOST_REQUIRE(slow.start_checks(now) == Bots{1});
    slow.finished(1, reached, now);

    now += 3s;
    slow.check_soon(1);
    BOOST_CHECK(slow.start_checks(now).empty());

    // the request does not linger until the bot goes stale
    now += 10s;
    BOOST_CHECK(slow.start_checks(now).empty());
}

BOOST_AUTO_TEST_CASE(always_reachable_needs_no_checks)
{
    Reachability::Config cfg;
    cfg.always_reachable = true;
    Reachability always(cfg);
    always.add_bot(1);
    always.check_soon(1);

    BOOST_CHECK(always.start_checks(now, {1, 2}).empty());
    BOOST_CHECK(always.reachable(1, now));
    BOOST_CHECK(always.reachable(2, now));
    BOOST_CHECK(always.last_reached(now).at(1) == Reachability::Clock::duration::zero());
}

BOOST_AUTO_TEST_CASE(freshness_is_configurable)
{
    Reachability::Config cfg;
    cfg.freshness = 30s;
    Reachability reach30(cfg);
    reach30.add_bot(1);
    BOOST_REQUIRE(reach30.start_checks(now) == Bots{1});
    reach30.finished(1, reached, now);
    BOOST_CHECK(reach30.reachable(1, now + 30s));
    BOOST_CHECK(!reach30.reachable(1, now + 31s));
}

BOOST_AUTO_TEST_SUITE_END()

} // namespace hub
} // namespace jaiabot
