#define BOOST_TEST_MODULE jaiabot_test_utils_seafloor_depth
#include <boost/test/included/unit_test.hpp>

#include <stdexcept>
#include <vector>

#include <boost/units/quantity.hpp>
#include <boost/units/systems/si/length.hpp>

#include "jaiabot/utils/seafloor_depth.h"

namespace si = boost::units::si;
using Depth = boost::units::quantity<si::length>;
using jaiabot::utils::seafloor_depth;

// percentage
constexpr auto TOL = 0.0001;
const Depth band = 0.1 * si::meters;

std::vector<Depth> meters(const std::vector<double>& values)
{
    std::vector<Depth> depths;
    for (auto v : values) depths.push_back(v * si::meters);
    return depths;
}

BOOST_AUTO_TEST_CASE(SettledOnBottom_AveragesWholeWindow)
{
    auto depths = meters({5.00, 5.03, 4.98, 5.02, 4.99, 5.04});
    BOOST_CHECK_CLOSE(seafloor_depth(depths, band).value(), 30.06 / 6, TOL);
}

BOOST_AUTO_TEST_CASE(RoseOffBottom_UsesSamplesNearDeepest)
{
    // bot2 fleet64 2026-07-07: prop fouled on the bottom, bot rose before bottoming was declared
    auto depths = meters({3.63, 3.67, 3.64, 3.63, 3.62, 3.61, 3.58, 3.55, 3.52, 3.45, 3.38,
                          3.31, 3.21, 3.11, 3.02, 2.91, 2.79, 2.68, 2.54, 2.38, 2.29, 2.17,
                          2.06, 1.92, 1.79, 1.65, 1.54, 1.40, 1.25, 1.12, 0.96, 0.83});
    BOOST_CHECK_CLOSE(seafloor_depth(depths, band).value(), 25.38 / 7, TOL);
}

BOOST_AUTO_TEST_CASE(DeepestLaterInWindow)
{
    auto depths = meters({4.00, 4.05, 4.12, 4.08, 3.95});
    BOOST_CHECK_CLOSE(seafloor_depth(depths, band).value(), 12.25 / 3, TOL);
}

BOOST_AUTO_TEST_CASE(SingleSample)
{
    BOOST_CHECK_CLOSE(seafloor_depth(meters({2.5}), band).value(), 2.5, TOL);
}

BOOST_AUTO_TEST_CASE(EmptyWindow_Throws)
{
    BOOST_CHECK_THROW(seafloor_depth(std::vector<Depth>{}, band), std::invalid_argument);
}
