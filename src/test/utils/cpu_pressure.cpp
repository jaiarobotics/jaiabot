#define BOOST_TEST_MODULE jaiabot_test_utils_cpu_pressure
#include <boost/test/included/unit_test.hpp>

#include <sstream>

#include "jaiabot/utils/cpu_pressure.h"

using jaiabot::utils::parse_cpu_pressure_some;

BOOST_AUTO_TEST_CASE(ParsesSomeLine)
{
    std::istringstream is("some avg10=32.80 avg60=28.57 avg300=27.54 total=480687064\n"
                          "full avg10=0.00 avg60=0.00 avg300=0.00 total=0\n");
    auto averages = parse_cpu_pressure_some(is);
    BOOST_REQUIRE(averages);
    BOOST_CHECK_CLOSE(averages->avg10, 32.80f, 0.001);
    BOOST_CHECK_CLOSE(averages->avg60, 28.57f, 0.001);
    BOOST_CHECK_CLOSE(averages->avg300, 27.54f, 0.001);
}

BOOST_AUTO_TEST_CASE(IgnoresFullLine)
{
    std::istringstream is("full avg10=90.00 avg60=90.00 avg300=90.00 total=1\n"
                          "some avg10=1.00 avg60=2.00 avg300=3.00 total=2\n");
    auto averages = parse_cpu_pressure_some(is);
    BOOST_REQUIRE(averages);
    BOOST_CHECK_CLOSE(averages->avg60, 2.0f, 0.001);
}

BOOST_AUTO_TEST_CASE(EmptyInputIsNone)
{
    std::istringstream is("");
    BOOST_CHECK(!parse_cpu_pressure_some(is));
}

BOOST_AUTO_TEST_CASE(MissingAverageIsNone)
{
    std::istringstream is("some avg10=1.00 avg300=3.00 total=2\n");
    BOOST_CHECK(!parse_cpu_pressure_some(is));
}

BOOST_AUTO_TEST_CASE(MalformedValueIsNone)
{
    std::istringstream is("some avg10=abc avg60=2.00 avg300=3.00 total=2\n");
    BOOST_CHECK(!parse_cpu_pressure_some(is));
}
