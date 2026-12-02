#define BOOST_TEST_MODULE jaiabot_test_health
#include <boost/test/included/unit_test.hpp>

#include <algorithm>
#include <string>

#include "jaiabot/health/health.h"
#include "jaiabot/messages/jaia_dccl.pb.h"

namespace jaiabot
{
namespace health
{
using goby::middleware::protobuf::HealthState;
using goby::middleware::protobuf::ProcessHealth;
using goby::middleware::protobuf::ThreadHealth;
using goby::middleware::protobuf::VehicleHealth;
using protobuf::Error;
using protobuf::Warning;

ProcessHealth& add_process(VehicleHealth& vehicle_health, const std::string& name,
                           HealthState state = goby::middleware::protobuf::HEALTH__OK)
{
    auto& proc = *vehicle_health.add_process();
    proc.set_name(name);
    proc.mutable_main()->set_name(name);
    proc.mutable_main()->set_state(state);
    return proc;
}

void add_error(ThreadHealth& thread, Error error)
{
    thread.MutableExtension(protobuf::jaiabot_thread)->add_error(error);
}

void add_warning(ThreadHealth& thread, Warning warning)
{
    thread.MutableExtension(protobuf::jaiabot_thread)->add_warning(warning);
}

// Some process must be unhealthy for populate_status_from_health to copy errors and warnings
VehicleHealth degraded_vehicle_health()
{
    VehicleHealth vehicle_health;
    add_process(vehicle_health, "jaiabot_fusion", goby::middleware::protobuf::HEALTH__DEGRADED);
    return vehicle_health;
}

template <typename T, typename Repeated> bool contains(const Repeated& values, T value)
{
    return std::ranges::find(values, value) != values.end();
}

const std::string pam = "jaiabot_driver_pam";

BOOST_AUTO_TEST_SUITE(populate_status_from_health_tests)

BOOST_AUTO_TEST_CASE(running_optional_app_has_no_not_responding_warning)
{
    auto vehicle_health = degraded_vehicle_health();
    add_process(vehicle_health, pam);

    protobuf::BotStatus status;
    populate_status_from_health(status, vehicle_health);

    BOOST_CHECK(!contains(status.warning(), protobuf::WARNING__NOT_RESPONDING__JAIABOT_PAM_DRIVER));
}

BOOST_AUTO_TEST_CASE(dead_optional_app_has_not_responding_warning)
{
    auto vehicle_health = degraded_vehicle_health();
    add_process(vehicle_health, pam, goby::middleware::protobuf::HEALTH__FAILED)
        .mutable_main()
        ->set_error(goby::middleware::protobuf::ERROR__PROCESS_DIED);

    protobuf::BotStatus status;
    populate_status_from_health(status, vehicle_health);

    BOOST_CHECK(contains(status.warning(), protobuf::WARNING__NOT_RESPONDING__JAIABOT_PAM_DRIVER));
}

BOOST_AUTO_TEST_CASE(optional_app_errors_are_reported)
{
    auto vehicle_health = degraded_vehicle_health();
    add_error(*add_process(vehicle_health, pam).mutable_main(),
              protobuf::ERROR__FAILED__PYTHON_JAIABOT_PAM);

    protobuf::BotStatus status;
    populate_status_from_health(status, vehicle_health);

    BOOST_CHECK(contains(status.error(), protobuf::ERROR__FAILED__PYTHON_JAIABOT_PAM));
}

BOOST_AUTO_TEST_CASE(child_thread_errors_and_warnings_are_reported)
{
    auto vehicle_health = degraded_vehicle_health();
    auto& main = *add_process(vehicle_health, "jaiabot_health").mutable_main();
    auto& grandchild = *main.add_child()->add_child();
    add_error(grandchild, protobuf::ERROR__VEHICLE__VERY_LOW_BATTERY);
    add_warning(grandchild, protobuf::WARNING__VEHICLE__LOW_BATTERY);

    protobuf::BotStatus status;
    populate_status_from_health(status, vehicle_health);

    BOOST_CHECK(contains(status.error(), protobuf::ERROR__VEHICLE__VERY_LOW_BATTERY));
    BOOST_CHECK(contains(status.warning(), protobuf::WARNING__VEHICLE__LOW_BATTERY));
}

BOOST_AUTO_TEST_CASE(errors_keep_report_order_without_duplicates)
{
    auto vehicle_health = degraded_vehicle_health();
    auto& main = *add_process(vehicle_health, "jaiabot_health").mutable_main();
    add_error(main, protobuf::ERROR__VEHICLE__CRITICALLY_LOW_BATTERY);
    add_error(main, protobuf::ERROR__MISSING_DATA__GPS_FIX);
    add_error(*main.add_child(), protobuf::ERROR__VEHICLE__CRITICALLY_LOW_BATTERY);

    const std::vector<Error> expected{protobuf::ERROR__VEHICLE__CRITICALLY_LOW_BATTERY,
                                      protobuf::ERROR__MISSING_DATA__GPS_FIX};
    BOOST_CHECK(VehicleHealth_get_all_errors(vehicle_health) == expected);
}

BOOST_AUTO_TEST_CASE(truncation_keeps_the_first_reported_errors)
{
    auto vehicle_health = degraded_vehicle_health();
    auto& main = *add_process(vehicle_health, "jaiabot_health").mutable_main();
    add_error(main, protobuf::ERROR__VEHICLE__CRITICALLY_LOW_BATTERY);
    for (auto error :
         {protobuf::ERROR__FAILED__JAIABOT_HUB_MANAGER, protobuf::ERROR__FAILED__JAIABOT_FUSION,
          protobuf::ERROR__NOT_RESPONDING__JAIABOT_BLUEROBOTICS_PRESSURE_SENSOR_DRIVER,
          protobuf::ERROR__NOT_RESPONDING__JAIABOT_IMU, protobuf::ERROR__MISSING_DATA__GPS_FIX,
          protobuf::ERROR__MISSING_DATA__PRESSURE})
        add_error(main, error);

    protobuf::BotStatus status;
    populate_status_from_health(status, vehicle_health);

    BOOST_REQUIRE_EQUAL(status.error_size(), 5);
    BOOST_CHECK_EQUAL(status.error(0), protobuf::ERROR__VEHICLE__CRITICALLY_LOW_BATTERY);
    BOOST_CHECK_EQUAL(status.error(4), protobuf::ERROR__TOO_MANY_ERRORS_TO_REPORT_ALL);
}

BOOST_AUTO_TEST_SUITE_END()

} // namespace health
} // namespace jaiabot
