#define BOOST_TEST_MODULE jaiabot_test_utils_dive_throttle_bounds
#include <boost/test/included/unit_test.hpp>

#include <limits>

#include "PID/PID.h"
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

Bounds zero_net_buoyancy_throttle(int throttle)
{
    Bounds bounds;
    bounds.mutable_motor()->set_throttle_zero_net_buoyancy(throttle);
    return bounds;
}

// The depth PID as jaiabot_pid_control sets it up, with proportional gain only
struct DepthPid
{
    float depth{0};
    float target_depth{0};
    float output{0};
    Pid pid{&depth, &output, &target_depth, 10, 0, 0};
    DiveThrottleBounds bounds{configured()};

    DepthPid()
    {
        pid.set_auto();
        pid.set_direction(E_PID_REVERSE);
        bounds.limit_depth_pid(pid);
    }

    void update_bounds(const Bounds& update)
    {
        bounds.merge(update);
        bounds.limit_depth_pid(pid);
    }

    float motor_throttle(float at_depth, float to_depth)
    {
        depth = at_depth;
        target_depth = to_depth;
        pid.compute();
        return bounds.motor_throttle(output);
    }
};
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

BOOST_FIXTURE_TEST_CASE(DepthPidHoldsDepthWithTheZeroNetBuoyancyThrottle, DepthPid)
{
    BOOST_CHECK_EQUAL(motor_throttle(2, 2), -30);
    BOOST_CHECK_EQUAL(motor_throttle(2, 3), -40);
    BOOST_CHECK_EQUAL(motor_throttle(6, 2), 0);
}

BOOST_FIXTURE_TEST_CASE(DepthPidThrottleFollowsAnUpdate, DepthPid)
{
    update_bounds(zero_net_buoyancy_throttle(-10));

    BOOST_CHECK_EQUAL(motor_throttle(2, 2), -10);
    BOOST_CHECK_EQUAL(motor_throttle(2, 3), -20);
    BOOST_CHECK_EQUAL(motor_throttle(6, 2), 0);
}

BOOST_FIXTURE_TEST_CASE(ZeroNetBuoyancyThrottleThatLeavesNoDepthPidRangeIsRefused, DepthPid)
{
    update_bounds(motor_throttles(100, -60, 30));

    BOOST_CHECK_EQUAL(bounds.throttle_zero_net_buoyancy(), -30);
    BOOST_CHECK_EQUAL(bounds.throttle_dive(), -60);
    BOOST_CHECK_EQUAL(bounds.throttle_ascent(), 30);
    BOOST_CHECK_EQUAL(motor_throttle(2, 3), -40);
    BOOST_CHECK_EQUAL(motor_throttle(6, 2), 0);
}

BOOST_FIXTURE_TEST_CASE(DepthPidNeverDrivesForwardAfterAnUpdate, DepthPid)
{
    for (int throttle = -100; throttle <= 100; ++throttle)
    {
        update_bounds(zero_net_buoyancy_throttle(throttle));

        BOOST_CHECK_LE(motor_throttle(6, 2), 0);
    }
}

BOOST_AUTO_TEST_CASE(MergeReportsARefusedZeroNetBuoyancyThrottle)
{
    DiveThrottleBounds bounds;

    BOOST_CHECK(bounds.merge(zero_net_buoyancy_throttle(99)));
    BOOST_CHECK_EQUAL(bounds.throttle_zero_net_buoyancy(), 99);

    BOOST_CHECK(!bounds.merge(zero_net_buoyancy_throttle(100)));
    BOOST_CHECK_EQUAL(bounds.throttle_zero_net_buoyancy(), 99);
}

BOOST_AUTO_TEST_CASE(RefusedZeroNetBuoyancyThrottleLeavesTheDefault)
{
    DiveThrottleBounds bounds;

    BOOST_CHECK(!bounds.merge(zero_net_buoyancy_throttle(100)));
    BOOST_CHECK_EQUAL(bounds.throttle_zero_net_buoyancy(), -35);
}

BOOST_AUTO_TEST_CASE(ZeroNetBuoyancyThrottleOutsideTheThrottleRangeIsRefused)
{
    DiveThrottleBounds bounds;

    BOOST_CHECK(bounds.merge(zero_net_buoyancy_throttle(-100)));
    BOOST_CHECK_EQUAL(bounds.throttle_zero_net_buoyancy(), -100);

    for (int throttle :
         {-101, 101, std::numeric_limits<int>::min(), std::numeric_limits<int>::max()})
    {
        BOOST_CHECK(!bounds.merge(zero_net_buoyancy_throttle(throttle)));
        BOOST_CHECK_EQUAL(bounds.throttle_zero_net_buoyancy(), -100);
    }
}

BOOST_AUTO_TEST_CASE(ClearingAnUnusableZeroNetBuoyancyThrottleKeepsTheOtherBounds)
{
    Bounds update = motor_throttles(100, -60, 30);
    update.mutable_rudder()->set_center(1400);

    BOOST_CHECK(!DiveThrottleBounds::clear_unusable_zero_net_buoyancy(update));
    BOOST_CHECK(!update.motor().has_throttle_zero_net_buoyancy());
    BOOST_CHECK_EQUAL(update.motor().throttle_dive(), -60);
    BOOST_CHECK_EQUAL(update.motor().throttle_ascent(), 30);
    BOOST_CHECK_EQUAL(update.rudder().center(), 1400);
}

BOOST_AUTO_TEST_CASE(UsableOrUnsetZeroNetBuoyancyThrottleIsNotCleared)
{
    Bounds usable = zero_net_buoyancy_throttle(-50);
    BOOST_CHECK(DiveThrottleBounds::clear_unusable_zero_net_buoyancy(usable));
    BOOST_CHECK_EQUAL(usable.motor().throttle_zero_net_buoyancy(), -50);

    Bounds unset;
    unset.mutable_rudder()->set_center(1400);
    BOOST_CHECK(DiveThrottleBounds::clear_unusable_zero_net_buoyancy(unset));
    BOOST_CHECK(!unset.has_motor());
}

BOOST_AUTO_TEST_CASE(SavedBoundsKeepTheThrottleThatARefusedUpdateLeftInUse)
{
    const Bounds saved = zero_net_buoyancy_throttle(-50);
    DiveThrottleBounds in_use;
    in_use.merge(saved);

    Bounds update = zero_net_buoyancy_throttle(100);
    in_use.merge(update);
    DiveThrottleBounds::clear_unusable_zero_net_buoyancy(update);
    Bounds resaved = saved;
    resaved.MergeFrom(update);

    DiveThrottleBounds after_restart;
    after_restart.merge(resaved);
    BOOST_CHECK_EQUAL(after_restart.throttle_zero_net_buoyancy(), -50);
    BOOST_CHECK_EQUAL(after_restart.throttle_zero_net_buoyancy(),
                      in_use.throttle_zero_net_buoyancy());
}
