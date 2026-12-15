#define BOOST_TEST_MODULE jaiabot_test_pid_control_pid
#include <boost/test/included/unit_test.hpp>

#include <cmath>
#include <cstdint>
#include <limits>

#include "PID/PID.h"

namespace
{
// percentage
constexpr auto TOL = 0.001;
constexpr float not_a_number = std::numeric_limits<float>::quiet_NaN();
constexpr float infinity = std::numeric_limits<float>::infinity();

struct Controller
{
    std::uint64_t now_ms{1000};
    float input{0};
    float output{0};
    float setpoint{0};
    Pid pid;

    Controller(float kp, float ki, float kd) : pid(&input, &output, &setpoint, kp, ki, kd)
    {
        pid.set_clock([this] { return now_ms; });
        pid.set_limits(-100.0, 100.0);
        pid.set_auto();
    }

    // one sample period later
    float step()
    {
        now_ms += 100;
        if (pid.need_compute())
            pid.compute();
        return output;
    }

    void check_gains(float kp, float ki, float kd)
    {
        BOOST_CHECK_CLOSE(pid.get_Kp(), kp, TOL);
        BOOST_CHECK_CLOSE(pid.get_Ki(), ki, TOL);
        BOOST_CHECK_CLOSE(pid.get_Kd(), kd, TOL);
    }
};
} // namespace

BOOST_AUTO_TEST_CASE(TuneSetsGains)
{
    Controller c(1, 2, 3);
    c.pid.tune(4, 5, 6);
    c.check_gains(4, 5, 6);
}

BOOST_AUTO_TEST_CASE(TuneIgnoresNotANumberGains)
{
    Controller c(1, 2, 3);
    c.pid.tune(not_a_number, 5, 6);
    c.check_gains(1, 2, 3);
    c.pid.tune(4, not_a_number, 6);
    c.check_gains(1, 2, 3);
    c.pid.tune(4, 5, not_a_number);
    c.check_gains(1, 2, 3);
    c.pid.tune(not_a_number, not_a_number, not_a_number);
    c.check_gains(1, 2, 3);
}

BOOST_AUTO_TEST_CASE(TuneIgnoresInfiniteGains)
{
    Controller c(1, 2, 3);
    c.pid.tune(infinity, 5, 6);
    c.check_gains(1, 2, 3);
    c.pid.tune(4, infinity, 6);
    c.check_gains(1, 2, 3);
    c.pid.tune(4, 5, infinity);
    c.check_gains(1, 2, 3);
}

BOOST_AUTO_TEST_CASE(TuneIgnoresNegativeGains)
{
    Controller c(1, 2, 3);
    c.pid.tune(-4, 5, 6);
    c.check_gains(1, 2, 3);
    c.pid.tune(4, -5, 6);
    c.check_gains(1, 2, 3);
    c.pid.tune(4, 5, -6);
    c.check_gains(1, 2, 3);
}

BOOST_AUTO_TEST_CASE(OutputStaysFiniteAfterNotANumberGains)
{
    Controller c(1, 2, 3);
    c.setpoint = 10;
    c.pid.tune(not_a_number, not_a_number, not_a_number);
    BOOST_CHECK(std::isfinite(c.step()));
    // Kp * error + Ki * sample time * error
    BOOST_CHECK_CLOSE(c.output, 1 * 10 + 2 * 0.1 * 10, TOL);
}

BOOST_AUTO_TEST_CASE(GainsRejectedAtConstructionAreZero)
{
    Controller c(not_a_number, not_a_number, not_a_number);
    BOOST_CHECK_EQUAL(c.pid.get_Kp(), 0);
    BOOST_CHECK_EQUAL(c.pid.get_Ki(), 0);
    BOOST_CHECK_EQUAL(c.pid.get_Kd(), 0);

    c.setpoint = 10;
    BOOST_CHECK_EQUAL(c.step(), 0);
}

BOOST_AUTO_TEST_CASE(ResetClearsTheIntegral)
{
    Controller c(0, 1, 0);
    c.setpoint = 10;
    for (int i = 0; i < 20; ++i) c.step();
    BOOST_CHECK_CLOSE(c.output, 20, TOL);

    c.pid.reset();
    BOOST_CHECK_CLOSE(c.step(), 1, TOL);
}

BOOST_AUTO_TEST_CASE(ResetTakesTheCurrentInputAsTheLastOne)
{
    Controller c(0, 0, 1);
    c.step();
    c.input = 5;
    // Kd / sample time * change of input
    BOOST_CHECK_CLOSE(c.step(), -1 / 0.1 * 5, TOL);

    c.input = 50;
    c.pid.reset();
    BOOST_CHECK_SMALL(c.step(), 1e-6f);
}

BOOST_AUTO_TEST_CASE(ComputesOncePerSamplePeriod)
{
    Controller c(0, 1, 0);
    c.setpoint = 10;
    BOOST_CHECK_CLOSE(c.step(), 1, TOL);

    c.now_ms += 99;
    BOOST_CHECK(!c.pid.need_compute());
    c.now_ms += 1;
    BOOST_CHECK(c.pid.need_compute());
}
