#define BOOST_TEST_MODULE jaiabot_test_data_offload_commanding_hubs
#include <boost/test/included/unit_test.hpp>

#include "jaiabot/data_offload/commanding_hubs.h"

namespace jaiabot
{
namespace data_offload
{
constexpr int hub1 = 1;
constexpr int hub2 = 2;
constexpr int hub3 = 3;
constexpr bool succeeded = true;
constexpr bool failed = false;

struct Fixture
{
    CommandingHubs hubs;
};

BOOST_FIXTURE_TEST_SUITE(commanding_hubs_tests, Fixture)

BOOST_AUTO_TEST_CASE(nothing_is_archived_before_any_hub_commands)
{
    BOOST_CHECK(hubs.empty());
    BOOST_CHECK(!hubs.should_archive());
    BOOST_CHECK(!hubs.all_failed());
}

BOOST_AUTO_TEST_CASE(one_hub_that_succeeds_archives)
{
    hubs.add(hub1);
    BOOST_CHECK(!hubs.should_archive());
    BOOST_CHECK(hubs.record(hub1, succeeded));
    BOOST_CHECK(hubs.should_archive());
}

BOOST_AUTO_TEST_CASE(archive_waits_until_every_commanding_hub_is_done)
{
    hubs.add(hub1);
    hubs.add(hub2);
    BOOST_CHECK(hubs.record(hub1, succeeded));
    BOOST_CHECK(hubs.any_succeeded());
    BOOST_CHECK(!hubs.should_archive());

    BOOST_CHECK(hubs.record(hub2, succeeded));
    BOOST_CHECK(hubs.should_archive());
}

BOOST_AUTO_TEST_CASE(one_success_is_enough_once_the_others_fail)
{
    hubs.add(hub1);
    hubs.add(hub2);
    hubs.add(hub3);
    BOOST_CHECK(hubs.record(hub2, failed));
    BOOST_CHECK(hubs.record(hub1, succeeded));
    BOOST_CHECK(!hubs.should_archive());
    BOOST_CHECK(hubs.record(hub3, failed));
    BOOST_CHECK(!hubs.all_failed());
    BOOST_CHECK(hubs.should_archive());
}

BOOST_AUTO_TEST_CASE(all_failed_keeps_staging)
{
    hubs.add(hub1);
    hubs.add(hub2);
    BOOST_CHECK(hubs.record(hub1, failed));
    BOOST_CHECK(!hubs.all_failed());
    BOOST_CHECK(hubs.record(hub2, failed));
    BOOST_CHECK(hubs.all_failed());
    BOOST_CHECK(!hubs.any_pending());
    BOOST_CHECK(!hubs.should_archive());
}

BOOST_AUTO_TEST_CASE(a_retry_after_all_failed_can_still_archive)
{
    hubs.add(hub1);
    hubs.add(hub2);
    hubs.record(hub1, failed);
    hubs.record(hub2, failed);

    BOOST_CHECK(hubs.add(hub1));
    BOOST_CHECK(!hubs.all_failed());
    BOOST_CHECK(hubs.record(hub1, succeeded));
    BOOST_CHECK(hubs.should_archive());
}

BOOST_AUTO_TEST_CASE(activation_counts_waiting_hubs_as_failed)
{
    hubs.add(hub1);
    hubs.add(hub2);
    hubs.record(hub1, succeeded);
    BOOST_CHECK(!hubs.should_archive());

    hubs.fail_pending();
    BOOST_CHECK_EQUAL(hubs.hubs().at(hub2), protobuf::DataOffloadHub::FAILED);
    BOOST_CHECK(hubs.should_archive());
}

BOOST_AUTO_TEST_CASE(activation_with_no_success_keeps_staging)
{
    hubs.add(hub1);
    hubs.add(hub2);
    hubs.record(hub1, failed);

    hubs.fail_pending();
    BOOST_CHECK(hubs.all_failed());
    BOOST_CHECK(!hubs.should_archive());
}

BOOST_AUTO_TEST_CASE(archives_only_once)
{
    hubs.add(hub1);
    hubs.record(hub1, succeeded);
    BOOST_CHECK(hubs.should_archive());
    hubs.set_archived();
    BOOST_CHECK(!hubs.should_archive());

    hubs.fail_pending();
    BOOST_CHECK(!hubs.should_archive());
}

BOOST_AUTO_TEST_CASE(no_hub_joins_after_the_logs_are_archived)
{
    hubs.add(hub1);
    hubs.record(hub1, succeeded);
    hubs.set_archived();
    BOOST_CHECK(!hubs.add(hub2));
    BOOST_CHECK(!hubs.hubs().count(hub2));

    hubs.clear();
    BOOST_CHECK(hubs.add(hub2));
}

BOOST_AUTO_TEST_CASE(only_a_pending_hub_can_report)
{
    BOOST_CHECK(!hubs.record(hub1, succeeded));

    hubs.add(hub1);
    BOOST_CHECK(hubs.record(hub1, succeeded));
    BOOST_CHECK(!hubs.record(hub1, failed));
    BOOST_CHECK_EQUAL(hubs.hubs().at(hub1), protobuf::DataOffloadHub::SUCCEEDED);
}

BOOST_AUTO_TEST_CASE(a_repeat_command_offers_the_logs_again)
{
    hubs.add(hub1);
    hubs.add(hub2);
    hubs.record(hub1, succeeded);
    hubs.add(hub1);
    BOOST_CHECK_EQUAL(hubs.hubs().at(hub1), protobuf::DataOffloadHub::PENDING);
    hubs.record(hub2, failed);
    BOOST_CHECK(!hubs.should_archive());
}

BOOST_AUTO_TEST_CASE(status_lists_pending_hubs_first_within_its_limit)
{
    for (int hub_id = 1; hub_id <= 9; ++hub_id) hubs.add(hub_id);
    for (int hub_id = 1; hub_id <= 6; ++hub_id) hubs.record(hub_id, hub_id % 2);

    google::protobuf::RepeatedPtrField<protobuf::DataOffloadHub> field;
    hubs.populate(&field, 7);
    BOOST_REQUIRE_EQUAL(field.size(), 7);
    for (int i = 0; i < 3; ++i)
    {
        BOOST_CHECK_EQUAL(field.Get(i).hub_id(), 7 + i);
        BOOST_CHECK_EQUAL(field.Get(i).result(), protobuf::DataOffloadHub::PENDING);
    }
    BOOST_CHECK_EQUAL(field.Get(3).hub_id(), 1);
    BOOST_CHECK_EQUAL(field.Get(3).result(), protobuf::DataOffloadHub::SUCCEEDED);
    BOOST_CHECK_EQUAL(field.Get(4).result(), protobuf::DataOffloadHub::FAILED);
}

BOOST_AUTO_TEST_SUITE_END()

} // namespace data_offload
} // namespace jaiabot
