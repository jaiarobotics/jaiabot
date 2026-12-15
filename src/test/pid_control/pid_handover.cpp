#define BOOST_TEST_MODULE jaiabot_test_pid_control_pid_handover
#include <boost/test/included/unit_test.hpp>

#include <cstdint>

#include "pid_handover.h"

namespace
{
// percentage
constexpr auto TOL = 0.001;

// The transit and constant heading PIDs as jaiabot_pid_control sets them up
struct HeadingPids
{
    std::uint64_t now_ms{1000};
    // until the first heading arrives
    float heading{-1e10};
    float rudder{0};
    float target{0};
    Pid transit;
    Pid constant;
    jaiabot::apps::PidHandover rudder_pid;

    HeadingPids(float kp, float ki, float kd)
        : transit(&heading, &rudder, &target, kp, ki, kd),
          constant(&heading, &rudder, &target, kp, ki, kd)
    {
        for (Pid* pid : {&transit, &constant})
        {
            pid->set_clock([this] { return now_ms; });
            pid->set_limits(-100.0, 100.0);
            pid->set_auto();
        }
    }

    // one sample period later
    float step(Pid& pid)
    {
        now_ms += 100;
        rudder_pid.compute(pid);
        return rudder;
    }

    void manual_rudder(float value)
    {
        rudder_pid.release();
        rudder = value;
    }
};

struct IntegralOnly : HeadingPids
{
    IntegralOnly() : HeadingPids(0, 1, 0) {}
};

struct DerivativeOnly : HeadingPids
{
    DerivativeOnly() : HeadingPids(0, 0, 1) {}
};
} // namespace

BOOST_FIXTURE_TEST_CASE(IntegralBuildsWhileAPidKeepsTheRudder, IntegralOnly)
{
    heading = 0;
    target = 10;

    // Ki * sample time * error, each sample
    BOOST_CHECK_CLOSE(step(constant), 1, TOL);
    BOOST_CHECK_CLOSE(step(constant), 2, TOL);
    for (int i = 0; i < 18; ++i) step(constant);
    BOOST_CHECK_CLOSE(rudder, 20, TOL);
}

BOOST_FIXTURE_TEST_CASE(SwitchingToConstantHeadingClearsItsIntegral, IntegralOnly)
{
    heading = 0;
    target = 10;

    for (int i = 0; i < 20; ++i) step(constant);
    for (int i = 0; i < 5; ++i) step(transit);

    BOOST_CHECK_CLOSE(step(constant), 1, TOL);
}

BOOST_FIXTURE_TEST_CASE(SwitchingToTransitClearsItsIntegral, IntegralOnly)
{
    heading = 0;
    target = 10;

    for (int i = 0; i < 20; ++i) step(transit);
    for (int i = 0; i < 5; ++i) step(constant);

    BOOST_CHECK_CLOSE(step(transit), 1, TOL);
}

BOOST_FIXTURE_TEST_CASE(ConstantHeadingIntegralIsClearedAfterManualRudder, IntegralOnly)
{
    heading = 0;
    target = 10;

    for (int i = 0; i < 20; ++i) step(constant);
    manual_rudder(0);

    BOOST_CHECK_CLOSE(step(constant), 1, TOL);
}

BOOST_FIXTURE_TEST_CASE(TransitIntegralIsClearedAfterManualRudder, IntegralOnly)
{
    heading = 0;
    target = 10;

    for (int i = 0; i < 20; ++i) step(transit);
    manual_rudder(0);

    BOOST_CHECK_CLOSE(step(transit), 1, TOL);
}

BOOST_FIXTURE_TEST_CASE(DerivativeActsWhileAPidKeepsTheRudder, DerivativeOnly)
{
    heading = 0;
    step(transit);

    heading = 5;
    // Kd / sample time * change of heading
    BOOST_CHECK_CLOSE(step(transit), -1 / 0.1 * 5, TOL);
    BOOST_CHECK_SMALL(step(transit), 1e-6f);
}

BOOST_FIXTURE_TEST_CASE(SwitchingGivesNoDerivativeKick, DerivativeOnly)
{
    heading = 0;
    step(constant);

    for (int degrees = 1; degrees <= 90; ++degrees)
    {
        heading = degrees;
        step(transit);
    }
    step(transit);

    BOOST_CHECK_SMALL(step(constant), 1e-6f);
}

BOOST_FIXTURE_TEST_CASE(TakingTheRudderBackFromManualGivesNoDerivativeKick, DerivativeOnly)
{
    heading = 0;
    step(transit);

    manual_rudder(50);
    heading = 90;

    BOOST_CHECK_SMALL(step(transit), 1e-6f);
}

BOOST_FIXTURE_TEST_CASE(FirstHeadingGivesNoDerivativeKick, DerivativeOnly)
{
    heading = 90;
    target = 90;

    BOOST_CHECK_SMALL(step(transit), 1e-6f);
}

BOOST_FIXTURE_TEST_CASE(HeadingChangeWhileWaitingToTakeOverGivesNoDerivativeKick, DerivativeOnly)
{
    heading = 0;
    step(transit);
    now_ms += 20;
    rudder_pid.compute(constant);
    now_ms += 20;
    rudder_pid.compute(transit);

    heading = 15;
    now_ms += 60;
    rudder_pid.compute(transit);

    BOOST_CHECK_SMALL(rudder, 1e-6f);
}

BOOST_FIXTURE_TEST_CASE(PidTakingOverWaitsForItsSamplePeriod, IntegralOnly)
{
    heading = 0;
    target = 10;

    step(transit);
    now_ms += 10;
    rudder_pid.compute(constant);
    now_ms += 10;
    manual_rudder(30);
    rudder_pid.compute(transit);
    BOOST_CHECK_CLOSE(rudder, 30, TOL);

    BOOST_CHECK_CLOSE(step(transit), 1, TOL);
}
