#define BOOST_TEST_MODULE jaiabot_test_health_not_responding_error
#include <boost/test/included/unit_test.hpp>

#include "jaiabot/health/health.h"

using jaiabot::health::not_responding_error;
namespace protobuf = jaiabot::protobuf;

BOOST_AUTO_TEST_CASE(PythonDrivers)
{
    BOOST_CHECK_EQUAL(not_responding_error("jaiabot_driver_imu"),
                      protobuf::ERROR__NOT_RESPONDING__JAIABOT_DRIVER_IMU);
    BOOST_CHECK_EQUAL(not_responding_error("jaiabot_driver_pressure"),
                      protobuf::ERROR__NOT_RESPONDING__JAIABOT_DRIVER_PRESSURE);
}

BOOST_AUTO_TEST_CASE(AppsConfiguredAfterHealth)
{
    BOOST_CHECK_EQUAL(not_responding_error("jaiabot_comms_manager"),
                      protobuf::ERROR__NOT_RESPONDING__JAIABOT_COMMS_MANAGER);
    BOOST_CHECK_EQUAL(not_responding_error("jaiabot_ctd_manager"),
                      protobuf::ERROR__NOT_RESPONDING__JAIABOT_CTD_MANAGER);
}

BOOST_AUTO_TEST_CASE(GobyAndJaiabotApps)
{
    BOOST_CHECK_EQUAL(not_responding_error("gobyd"), protobuf::ERROR__NOT_RESPONDING__GOBYD);
    BOOST_CHECK_EQUAL(not_responding_error("goby_gps"), protobuf::ERROR__NOT_RESPONDING__GOBY_GPS);
    BOOST_CHECK_EQUAL(not_responding_error("jaiabot_fusion"),
                      protobuf::ERROR__NOT_RESPONDING__JAIABOT_FUSION);
    BOOST_CHECK_EQUAL(not_responding_error("JAIABOT_FUSION"),
                      protobuf::ERROR__NOT_RESPONDING__JAIABOT_FUSION);
}

BOOST_AUTO_TEST_CASE(UnmappedAppIsUnknown)
{
    BOOST_CHECK_EQUAL(not_responding_error("jaiabot_no_such_app"),
                      protobuf::ERROR__NOT_RESPONDING__UNKNOWN_APP);
    BOOST_CHECK_EQUAL(not_responding_error(""), protobuf::ERROR__NOT_RESPONDING__UNKNOWN_APP);
}
