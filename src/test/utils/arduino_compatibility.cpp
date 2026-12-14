#define BOOST_TEST_MODULE jaiabot_test_utils_arduino_compatibility
#include <boost/test/included/unit_test.hpp>

#include "jaiabot/utils/arduino_compatibility.h"

using jaiabot::utils::arduino_link_after_response;
using jaiabot::utils::ArduinoLink;
using jaiabot::utils::ArduinoVersionTable;
using jaiabot::utils::is_version_less_than_or_equal;

namespace
{
const std::string app_version = "3.1.0";

// Arduino version 3 works with every jaiabot version from 2.4.0, version 2 with 1.0.0 to 2.3.9
const ArduinoVersionTable table{{3, {"2.4.0", ""}}, {2, {"1.0.0", "2.3.9"}}};

ArduinoLink after_response(std::uint32_t arduino_version, ArduinoLink link = {})
{
    return arduino_link_after_response(link, table, arduino_version, app_version);
}
} // namespace

BOOST_AUTO_TEST_CASE(NoResponseIsNotConnected)
{
    ArduinoLink link;
    BOOST_CHECK(!link.connected);
    BOOST_CHECK(!link.compatible);
}

BOOST_AUTO_TEST_CASE(VersionInRangeIsCompatible)
{
    auto link = after_response(3);
    BOOST_CHECK(link.connected);
    BOOST_CHECK(link.compatible);
}

BOOST_AUTO_TEST_CASE(VersionOutOfRangeIsConnectedButIncompatible)
{
    auto link = after_response(2);
    BOOST_CHECK(link.connected);
    BOOST_CHECK(!link.compatible);
}

BOOST_AUTO_TEST_CASE(VersionNotInTableIsConnectedButIncompatible)
{
    auto link = after_response(4);
    BOOST_CHECK(link.connected);
    BOOST_CHECK(!link.compatible);
}

BOOST_AUTO_TEST_CASE(EmptyTableIsConnectedButIncompatible)
{
    auto link = arduino_link_after_response({}, {}, 3, app_version);
    BOOST_CHECK(link.connected);
    BOOST_CHECK(!link.compatible);
}

BOOST_AUTO_TEST_CASE(CompatibleVersionAfterOneNotInTableIsCompatible)
{
    auto link = after_response(3, after_response(4));
    BOOST_CHECK(link.connected);
    BOOST_CHECK(link.compatible);
}

BOOST_AUTO_TEST_CASE(CompatibleVersionAfterOneOutOfRangeIsCompatible)
{
    auto link = after_response(3, after_response(2));
    BOOST_CHECK(link.connected);
    BOOST_CHECK(link.compatible);
}

BOOST_AUTO_TEST_CASE(StaysCompatible)
{
    auto link = after_response(4, after_response(3));
    BOOST_CHECK(link.connected);
    BOOST_CHECK(link.compatible);
}

BOOST_AUTO_TEST_CASE(AppOlderThanCompatibleFromIsIncompatible)
{
    auto link = arduino_link_after_response({}, table, 3, "2.3.9");
    BOOST_CHECK(link.connected);
    BOOST_CHECK(!link.compatible);
}

BOOST_AUTO_TEST_CASE(RangeIncludesBothEnds)
{
    BOOST_CHECK(arduino_link_after_response({}, table, 2, "1.0.0").compatible);
    BOOST_CHECK(arduino_link_after_response({}, table, 2, "2.3.9").compatible);
    BOOST_CHECK(!arduino_link_after_response({}, table, 2, "2.3.10").compatible);
}

BOOST_AUTO_TEST_CASE(VersionsCompareByNumberNotByText)
{
    BOOST_CHECK(is_version_less_than_or_equal("2.4.0", "2.10.0"));
    BOOST_CHECK(!is_version_less_than_or_equal("2.10.0", "2.4.0"));
    BOOST_CHECK(is_version_less_than_or_equal("2.4.0", "2.4.0"));
    BOOST_CHECK(is_version_less_than_or_equal("2.4.0", "3.0.0"));
    BOOST_CHECK(!is_version_less_than_or_equal("3.0.0", "2.9.9"));
}

BOOST_AUTO_TEST_CASE(EmptyVersionAcceptsAll)
{
    BOOST_CHECK(is_version_less_than_or_equal("", "2.4.0"));
    BOOST_CHECK(is_version_less_than_or_equal("2.4.0", ""));
}
