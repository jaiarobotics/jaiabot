#define BOOST_TEST_MODULE jaiabot_test_hub_log_transfer_scheduler
#include <boost/test/included/unit_test.hpp>

#include "jaiabot/hub/log_transfer_scheduler.h"

namespace jaiabot
{
namespace hub
{
using Scheduler = LogTransferScheduler;
using Kind = Scheduler::Kind;
using Result = Scheduler::Result;
using std::chrono::seconds;

constexpr bool full_offload_busy = true;
constexpr bool no_full_offload = false;

const Scheduler::Clock::time_point t0{std::chrono::hours(1000)};

Scheduler::Config with_cloudhub()
{
    Scheduler::Config cfg;
    cfg.cloudhub_upload_enabled = true;
    return cfg;
}

std::optional<int> next_sync_bot(Scheduler& scheduler, Scheduler::Clock::time_point now)
{
    auto transfer = scheduler.next(now, no_full_offload);
    if (!transfer)
        return std::nullopt;
    BOOST_REQUIRE(transfer->kind == Kind::MINIMAL_SYNC);
    scheduler.finished(Result::SUCCESS, now);
    return transfer->bot_id;
}

BOOST_AUTO_TEST_CASE(a_bot_heard_on_wifi_is_synced)
{
    Scheduler scheduler({}, t0);
    scheduler.heard_on_wifi(1, t0);
    auto transfer = scheduler.next(t0 + seconds(1), no_full_offload);
    BOOST_REQUIRE(transfer);
    BOOST_CHECK(transfer->kind == Kind::MINIMAL_SYNC);
    BOOST_CHECK_EQUAL(transfer->bot_id, 1);
}

BOOST_AUTO_TEST_CASE(a_bot_not_heard_recently_on_wifi_is_not_synced)
{
    Scheduler scheduler({}, t0);
    BOOST_CHECK(!scheduler.next(t0, no_full_offload));

    scheduler.heard_on_wifi(1, t0);
    BOOST_CHECK(!scheduler.next(t0 + seconds(11), no_full_offload));
}

BOOST_AUTO_TEST_CASE(a_bot_is_synced_again_only_after_the_interval)
{
    Scheduler scheduler({}, t0);
    scheduler.heard_on_wifi(1, t0);
    BOOST_CHECK_EQUAL(*next_sync_bot(scheduler, t0), 1);

    scheduler.heard_on_wifi(1, t0 + seconds(59));
    BOOST_CHECK(!next_sync_bot(scheduler, t0 + seconds(59)));

    scheduler.heard_on_wifi(1, t0 + seconds(60));
    BOOST_CHECK_EQUAL(*next_sync_bot(scheduler, t0 + seconds(60)), 1);
}

BOOST_AUTO_TEST_CASE(a_failed_sync_waits_the_interval_too)
{
    Scheduler scheduler({}, t0);
    scheduler.heard_on_wifi(1, t0);
    BOOST_REQUIRE(scheduler.next(t0, no_full_offload));
    scheduler.finished(Result::FAILURE, t0 + seconds(5));

    scheduler.heard_on_wifi(1, t0 + seconds(30));
    BOOST_CHECK(!scheduler.next(t0 + seconds(30), no_full_offload));
    BOOST_CHECK(scheduler.last_sync_success().empty());
}

BOOST_AUTO_TEST_CASE(only_a_complete_sync_counts_as_the_last_success)
{
    Scheduler scheduler({}, t0);
    scheduler.heard_on_wifi(1, t0);
    scheduler.heard_on_wifi(2, t0);
    BOOST_REQUIRE(scheduler.next(t0, no_full_offload));
    scheduler.finished(Result::SUCCESS, t0 + seconds(2));
    BOOST_REQUIRE(scheduler.next(t0 + seconds(2), no_full_offload));
    scheduler.finished(Result::INCOMPLETE, t0 + seconds(4));

    BOOST_CHECK_EQUAL(scheduler.last_sync_success().size(), 1);
    BOOST_CHECK(scheduler.last_sync_success().at(1) == t0 + seconds(2));
}

BOOST_AUTO_TEST_CASE(one_transfer_runs_at_a_time)
{
    Scheduler scheduler({}, t0);
    scheduler.heard_on_wifi(1, t0);
    scheduler.heard_on_wifi(2, t0);
    BOOST_REQUIRE(scheduler.next(t0, no_full_offload));
    BOOST_CHECK(!scheduler.next(t0 + seconds(1), no_full_offload));

    scheduler.finished(Result::SUCCESS, t0 + seconds(2));
    BOOST_CHECK(scheduler.next(t0 + seconds(2), no_full_offload));
}

BOOST_AUTO_TEST_CASE(bots_are_synced_in_turn)
{
    Scheduler scheduler({}, t0);
    auto now = t0;
    for (int bot_id : {3, 1, 2}) scheduler.heard_on_wifi(bot_id, now);

    BOOST_CHECK_EQUAL(*next_sync_bot(scheduler, now), 1);
    BOOST_CHECK_EQUAL(*next_sync_bot(scheduler, now), 2);
    BOOST_CHECK_EQUAL(*next_sync_bot(scheduler, now), 3);
    BOOST_CHECK(!next_sync_bot(scheduler, now));

    // all due again at once: the turn carries on from bot 3, wrapping to bot 1
    now += seconds(60);
    for (int bot_id : {1, 2, 3}) scheduler.heard_on_wifi(bot_id, now);
    BOOST_CHECK_EQUAL(*next_sync_bot(scheduler, now), 1);

    // bot 1 has just synced, so a bot that comes into range after it goes before it next time
    now += seconds(60);
    for (int bot_id : {1, 2, 3, 4}) scheduler.heard_on_wifi(bot_id, now);
    BOOST_CHECK_EQUAL(*next_sync_bot(scheduler, now), 2);
    BOOST_CHECK_EQUAL(*next_sync_bot(scheduler, now), 3);
    BOOST_CHECK_EQUAL(*next_sync_bot(scheduler, now), 4);
    BOOST_CHECK_EQUAL(*next_sync_bot(scheduler, now), 1);
}

BOOST_AUTO_TEST_CASE(nothing_starts_while_a_full_offload_runs_or_is_queued)
{
    Scheduler scheduler(with_cloudhub(), t0);
    scheduler.heard_on_wifi(1, t0);
    BOOST_CHECK(!scheduler.next(t0, full_offload_busy));
    BOOST_CHECK(scheduler.next(t0 + seconds(1), no_full_offload));
}

BOOST_AUTO_TEST_CASE(a_full_offload_interrupts_the_running_transfer)
{
    Scheduler scheduler({}, t0);
    scheduler.heard_on_wifi(1, t0);
    BOOST_CHECK(!scheduler.should_interrupt(full_offload_busy));
    BOOST_REQUIRE(scheduler.next(t0, no_full_offload));
    BOOST_CHECK(!scheduler.should_interrupt(no_full_offload));
    BOOST_CHECK(scheduler.should_interrupt(full_offload_busy));
}

BOOST_AUTO_TEST_CASE(disabled_sync_never_starts)
{
    Scheduler::Config cfg;
    cfg.minimal_sync_enabled = false;
    Scheduler scheduler(cfg, t0);
    scheduler.heard_on_wifi(1, t0);
    BOOST_CHECK(!scheduler.next(t0, no_full_offload));
}

BOOST_AUTO_TEST_CASE(cloudhub_upload_is_off_by_default)
{
    BOOST_CHECK(!Scheduler::Config().cloudhub_upload_enabled);

    Scheduler scheduler({}, t0);
    scheduler.heard_on_wifi(1, t0);
    BOOST_REQUIRE(next_sync_bot(scheduler, t0));

    for (auto now = t0; now < t0 + std::chrono::hours(3); now += seconds(1))
        BOOST_REQUIRE(!scheduler.next(now, no_full_offload));
    BOOST_REQUIRE(!scheduler.next(t0 + std::chrono::hours(3), full_offload_busy));
    BOOST_CHECK(!scheduler.next(t0 + std::chrono::hours(3) + seconds(1), no_full_offload));
}

BOOST_AUTO_TEST_CASE(cloudhub_uploads_minimal_logs_then_full_logs)
{
    Scheduler scheduler(with_cloudhub(), t0);

    auto transfer = scheduler.next(t0, no_full_offload);
    BOOST_REQUIRE(transfer);
    BOOST_CHECK(transfer->kind == Kind::CLOUDHUB_MINIMAL);
    scheduler.finished(Result::SUCCESS, t0 + seconds(1));

    transfer = scheduler.next(t0 + seconds(1), no_full_offload);
    BOOST_REQUIRE(transfer);
    BOOST_CHECK(transfer->kind == Kind::CLOUDHUB_OFFLOAD);
    scheduler.finished(Result::SUCCESS, t0 + seconds(2));

    BOOST_CHECK(!scheduler.next(t0 + seconds(2), no_full_offload));
}

BOOST_AUTO_TEST_CASE(a_minimal_sync_goes_before_cloudhub_uploads)
{
    Scheduler scheduler(with_cloudhub(), t0);
    scheduler.heard_on_wifi(1, t0);
    auto transfer = scheduler.next(t0, no_full_offload);
    BOOST_REQUIRE(transfer);
    BOOST_CHECK(transfer->kind == Kind::MINIMAL_SYNC);
}

BOOST_AUTO_TEST_CASE(each_successful_sync_is_followed_by_a_minimal_upload_before_full_logs)
{
    Scheduler scheduler(with_cloudhub(), t0);
    BOOST_REQUIRE(scheduler.next(t0, no_full_offload)->kind == Kind::CLOUDHUB_MINIMAL);
    scheduler.finished(Result::SUCCESS, t0 + seconds(1));

    // full logs are uploading when the bot comes into range
    auto now = t0 + seconds(1);
    BOOST_REQUIRE(scheduler.next(now, no_full_offload)->kind == Kind::CLOUDHUB_OFFLOAD);
    scheduler.heard_on_wifi(1, now + seconds(10));
    scheduler.finished(Result::INCOMPLETE, now + seconds(10));

    now += seconds(10);
    BOOST_REQUIRE(scheduler.next(now, no_full_offload)->kind == Kind::MINIMAL_SYNC);
    scheduler.finished(Result::SUCCESS, now + seconds(1));

    // the minimal upload waits for its interval, and the full logs carry on meanwhile
    now += seconds(1);
    BOOST_REQUIRE(scheduler.next(now, no_full_offload)->kind == Kind::CLOUDHUB_OFFLOAD);
    scheduler.finished(Result::INCOMPLETE, t0 + seconds(300));

    auto transfer = scheduler.next(t0 + seconds(300), no_full_offload);
    BOOST_REQUIRE(transfer);
    BOOST_CHECK(transfer->kind == Kind::CLOUDHUB_MINIMAL);
}

BOOST_AUTO_TEST_CASE(an_incomplete_upload_carries_on_at_the_next_chance)
{
    Scheduler scheduler(with_cloudhub(), t0);
    BOOST_REQUIRE(scheduler.next(t0, no_full_offload)->kind == Kind::CLOUDHUB_MINIMAL);
    scheduler.finished(Result::INCOMPLETE, t0 + seconds(5));

    auto transfer = scheduler.next(t0 + seconds(5), no_full_offload);
    BOOST_REQUIRE(transfer);
    BOOST_CHECK(transfer->kind == Kind::CLOUDHUB_MINIMAL);
}

BOOST_AUTO_TEST_CASE(an_unreachable_cloudhub_is_retried_after_the_retry_interval)
{
    Scheduler scheduler(with_cloudhub(), t0);
    BOOST_REQUIRE(scheduler.next(t0, no_full_offload));
    scheduler.finished(Result::FAILURE, t0 + seconds(10));

    BOOST_CHECK(!scheduler.next(t0 + seconds(129), no_full_offload));
    auto transfer = scheduler.next(t0 + seconds(130), no_full_offload);
    BOOST_REQUIRE(transfer);
    BOOST_CHECK(transfer->kind == Kind::CLOUDHUB_MINIMAL);
}

BOOST_AUTO_TEST_CASE(an_unreachable_cloudhub_does_not_hold_up_minimal_syncs)
{
    Scheduler scheduler(with_cloudhub(), t0);
    BOOST_REQUIRE(scheduler.next(t0, no_full_offload));
    scheduler.finished(Result::FAILURE, t0 + seconds(10));

    scheduler.heard_on_wifi(1, t0 + seconds(20));
    auto transfer = scheduler.next(t0 + seconds(20), no_full_offload);
    BOOST_REQUIRE(transfer);
    BOOST_CHECK(transfer->kind == Kind::MINIMAL_SYNC);
}

BOOST_AUTO_TEST_CASE(full_logs_are_uploaded_again_after_a_full_offload)
{
    Scheduler scheduler(with_cloudhub(), t0);
    for (auto kind : {Kind::CLOUDHUB_MINIMAL, Kind::CLOUDHUB_OFFLOAD})
    {
        BOOST_REQUIRE(scheduler.next(t0, no_full_offload)->kind == kind);
        scheduler.finished(Result::SUCCESS, t0);
    }
    BOOST_REQUIRE(!scheduler.next(t0 + seconds(1), no_full_offload));

    BOOST_REQUIRE(!scheduler.next(t0 + seconds(2), full_offload_busy));
    auto transfer = scheduler.next(t0 + seconds(3), no_full_offload);
    BOOST_REQUIRE(transfer);
    BOOST_CHECK(transfer->kind == Kind::CLOUDHUB_OFFLOAD);
}

BOOST_AUTO_TEST_CASE(full_logs_are_checked_for_upload_every_offload_interval)
{
    Scheduler scheduler(with_cloudhub(), t0);
    for (auto kind : {Kind::CLOUDHUB_MINIMAL, Kind::CLOUDHUB_OFFLOAD})
    {
        BOOST_REQUIRE(scheduler.next(t0, no_full_offload)->kind == kind);
        scheduler.finished(Result::SUCCESS, t0);
    }
    BOOST_REQUIRE(!scheduler.next(t0 + std::chrono::minutes(59), no_full_offload));
    auto transfer = scheduler.next(t0 + std::chrono::hours(1), no_full_offload);
    BOOST_REQUIRE(transfer);
    BOOST_CHECK(transfer->kind == Kind::CLOUDHUB_OFFLOAD);
}

} // namespace hub
} // namespace jaiabot
