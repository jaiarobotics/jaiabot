#define BOOST_TEST_MODULE jaiabot_test_utils_spike_filter
#include <boost/test/included/unit_test.hpp>

#include <vector>

#include "jaiabot/utils/spike_filter.h"

using jaiabot::utils::SpikeFilter;

constexpr double max_step = 1.0;

std::vector<bool> accepted(SpikeFilter filter, const std::vector<double>& readings)
{
    std::vector<bool> result;
    for (auto reading : readings) result.push_back(filter.accept(reading));
    return result;
}

void check(const std::vector<bool>& actual, const std::vector<bool>& expected)
{
    BOOST_CHECK_EQUAL_COLLECTIONS(actual.begin(), actual.end(), expected.begin(), expected.end());
}

BOOST_AUTO_TEST_CASE(FastDescent_AllAccepted)
{
    check(accepted(SpikeFilter(max_step), {0.0, 0.3, 0.6, 0.9, 1.2, 1.5, 1.8}),
          {true, true, true, true, true, true, true});
}

BOOST_AUTO_TEST_CASE(SingleDeepSpike_Rejected)
{
    // bot8 fleet8 2026-12-11 13:01:33, during powered descent (pressure_raw, dbar)
    check(accepted(SpikeFilter(max_step), {2.601, 2.652, 2.673, 20.319, 2.778, 2.826}),
          {true, true, true, false, true, true});
}

BOOST_AUTO_TEST_CASE(SingleShallowSpike_Rejected)
{
    // bot2 fleet8 2026-12-11 20:32:31, during a hold
    check(accepted(SpikeFilter(max_step), {2.084, 2.084, -18.475, 2.084, 2.080}),
          {true, true, false, true, true});
}

BOOST_AUTO_TEST_CASE(StepConfirmedByNextReading_Accepted)
{
    check(accepted(SpikeFilter(max_step), {1.0, 3.0, 3.05, 3.1}), {true, false, true, true});
}

BOOST_AUTO_TEST_CASE(TwoDifferentSpikes_BothRejected)
{
    check(accepted(SpikeFilter(max_step), {2.0, 25.4, -18.5, 2.05}), {true, false, false, true});
}

BOOST_AUTO_TEST_CASE(SpikeAsFirstReading_RecoversOnNextTwo)
{
    check(accepted(SpikeFilter(max_step), {25.4, 2.0, 2.05, 2.1}), {true, false, true, true});
}

BOOST_AUTO_TEST_CASE(ZeroMaxStep_AcceptsEverything)
{
    check(accepted(SpikeFilter(0), {2.0, 25.4, 2.0}), {true, true, true});
}
