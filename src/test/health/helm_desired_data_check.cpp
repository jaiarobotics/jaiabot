#define BOOST_TEST_MODULE jaiabot_test_health_helm_desired_data_check
#include <boost/test/included/unit_test.hpp>

#include "jaiabot/health/helm_desired_data_check.h"

using jaiabot::health::HelmDesiredDataCheck;
using Clock = HelmDesiredDataCheck::Clock;
using std::chrono::milliseconds;
using std::chrono::seconds;

namespace
{
const Clock::time_point t0{seconds(1000)};

HelmDesiredDataCheck check() { return HelmDesiredDataCheck(seconds(5)); }
} // namespace

BOOST_AUTO_TEST_CASE(NotInTransitNeverReports)
{
    auto c = check();
    c.set_in_transit(false, t0);
    BOOST_CHECK(!c.in_transit());
    BOOST_CHECK(!c.no_desired_data(false, t0 + seconds(60)));
}

// a health poll 0.18 s into a transit after a dive, before the helm's first desired course
BOOST_AUTO_TEST_CASE(PollJustAfterDiveIsWithinGracePeriod)
{
    auto c = check();
    c.set_in_transit(false, t0);
    c.set_in_transit(true, t0 + seconds(40));
    BOOST_CHECK(c.in_transit());
    BOOST_CHECK(!c.no_desired_data(false, t0 + seconds(40) + milliseconds(180)));
    BOOST_CHECK(!c.no_desired_data(false, t0 + seconds(44)));
}

BOOST_AUTO_TEST_CASE(NoDesiredDataAfterGracePeriodReports)
{
    auto c = check();
    c.set_in_transit(true, t0);
    BOOST_CHECK(c.no_desired_data(false, t0 + seconds(5)));
    BOOST_CHECK(c.no_desired_data(false, t0 + seconds(30)));
}

BOOST_AUTO_TEST_CASE(DesiredDataReceivedDoesNotReport)
{
    auto c = check();
    c.set_in_transit(true, t0);
    BOOST_CHECK(!c.no_desired_data(true, t0 + seconds(30)));
}

// the mission state is reported about once a second, so only a new transit restarts the grace period
BOOST_AUTO_TEST_CASE(RepeatedTransitStateKeepsStartTime)
{
    auto c = check();
    c.set_in_transit(true, t0);
    c.set_in_transit(true, t0 + seconds(3));
    c.set_in_transit(true, t0 + seconds(4));
    BOOST_CHECK(c.no_desired_data(false, t0 + seconds(6)));
}

BOOST_AUTO_TEST_CASE(NewTransitRestartsGracePeriod)
{
    auto c = check();
    c.set_in_transit(true, t0);
    c.set_in_transit(false, t0 + seconds(10));
    BOOST_CHECK(!c.no_desired_data(false, t0 + seconds(70)));
    c.set_in_transit(true, t0 + seconds(70));
    BOOST_CHECK(!c.no_desired_data(false, t0 + seconds(72)));
    BOOST_CHECK(c.no_desired_data(false, t0 + seconds(75)));
}
