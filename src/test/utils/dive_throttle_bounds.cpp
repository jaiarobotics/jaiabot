#define BOOST_TEST_MODULE jaiabot_test_utils_dive_throttle_bounds
#include <boost/test/included/unit_test.hpp>

#include "jaiabot/utils/dive_throttle_bounds.h"

using jaiabot::protobuf::Bounds;
using jaiabot::utils::DiveThrottleBounds;

namespace
{
Bounds motor_throttles(int zero_net_buoyancy, int dive, int ascent)
{
    Bounds bounds;
    auto& motor = *bounds.mutable_motor();
    motor.set_throttle_zero_net_buoyancy(zero_net_buoyancy);
    motor.set_throttle_dive(dive);
    motor.set_throttle_ascent(ascent);
    return bounds;
}

DiveThrottleBounds configured()
{
    DiveThrottleBounds bounds;
    bounds.merge(motor_throttles(-30, -50, 40));
    return bounds;
}
} // namespace

BOOST_AUTO_TEST_CASE(UnsetThrottlesUseDefaults)
{
    DiveThrottleBounds bounds;
    BOOST_CHECK_EQUAL(bounds.throttle_zero_net_buoyancy(), -35);
    BOOST_CHECK_EQUAL(bounds.throttle_dive(), -35);
    BOOST_CHECK_EQUAL(bounds.throttle_ascent(), 25);
}

BOOST_AUTO_TEST_CASE(ConfiguredThrottlesAreUsed)
{
    auto bounds = configured();
    BOOST_CHECK_EQUAL(bounds.throttle_zero_net_buoyancy(), -30);
    BOOST_CHECK_EQUAL(bounds.throttle_dive(), -50);
    BOOST_CHECK_EQUAL(bounds.throttle_ascent(), 40);
}

BOOST_AUTO_TEST_CASE(UpdateReplacesConfiguredThrottles)
{
    auto bounds = configured();
    bounds.merge(motor_throttles(-20, -60, 30));
    BOOST_CHECK_EQUAL(bounds.throttle_zero_net_buoyancy(), -20);
    BOOST_CHECK_EQUAL(bounds.throttle_dive(), -60);
    BOOST_CHECK_EQUAL(bounds.throttle_ascent(), 30);
}

BOOST_AUTO_TEST_CASE(PartialUpdateKeepsTheOtherThrottles)
{
    auto bounds = configured();

    Bounds update;
    update.mutable_motor()->set_throttle_dive(-70);
    bounds.merge(update);

    BOOST_CHECK_EQUAL(bounds.throttle_zero_net_buoyancy(), -30);
    BOOST_CHECK_EQUAL(bounds.throttle_dive(), -70);
    BOOST_CHECK_EQUAL(bounds.throttle_ascent(), 40);
}

BOOST_AUTO_TEST_CASE(UpdateOfOtherBoundsKeepsThrottles)
{
    auto bounds = configured();

    Bounds update;
    update.mutable_rudder()->set_center(1450);
    update.mutable_motor()->set_max_reverse(1300);
    bounds.merge(update);

    BOOST_CHECK_EQUAL(bounds.throttle_zero_net_buoyancy(), -30);
    BOOST_CHECK_EQUAL(bounds.throttle_dive(), -50);
    BOOST_CHECK_EQUAL(bounds.throttle_ascent(), 40);
}
