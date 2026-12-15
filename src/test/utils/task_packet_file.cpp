#define BOOST_TEST_MODULE jaiabot_test_utils_task_packet_file
#include <boost/test/included/unit_test.hpp>

#include <chrono>
#include <cstdlib>
#include <ctime>

#include "jaiabot/utils/task_packet_file.h"

using jaiabot::utils::task_packet_file_name;

namespace
{
goby::time::SystemClock::time_point unix_time(std::int64_t seconds)
{
    return goby::time::SystemClock::time_point(std::chrono::seconds(seconds));
}

// five hours behind UTC, written so that it needs no time zone database
struct LocalTimeBehindUTC
{
    LocalTimeBehindUTC()
    {
        setenv("TZ", "EST5", 1);
        tzset();
    }
};
} // namespace

BOOST_GLOBAL_FIXTURE(LocalTimeBehindUTC);

BOOST_AUTO_TEST_CASE(LocalTimeIsNotUTC)
{
    const std::time_t noon_utc = 1791201600;
    BOOST_REQUIRE_EQUAL(std::localtime(&noon_utc)->tm_hour, 7);
}

BOOST_AUTO_TEST_CASE(NameIsPlatformThenUTCTime)
{
    // 2026-10-05 12:00:00 UTC
    BOOST_CHECK_EQUAL(task_packet_file_name("bot1_fleet0", unix_time(1791201600)),
                      "bot1_fleet0_20261005T120000.taskpacket");
}

BOOST_AUTO_TEST_CASE(DateAndTimeAreZeroPadded)
{
    // 2027-01-02 03:04:05 UTC
    BOOST_CHECK_EQUAL(task_packet_file_name("bot12_fleet3", unix_time(1798859045)),
                      "bot12_fleet3_20270102T030405.taskpacket");
}
