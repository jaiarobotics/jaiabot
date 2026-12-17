#define BOOST_TEST_MODULE jaiabot_test_utils_wifi_chip_watchdog
#include <boost/test/included/unit_test.hpp>

#include "jaiabot/utils/wifi_chip_watchdog.h"

using jaiabot::utils::KernelLogRecord;
using jaiabot::utils::parse_kmsg_record;
using jaiabot::utils::WifiChipWatchdog;

namespace
{
constexpr std::uint64_t second = 1000000;

// as logged on bot2-fleet8 on 2026-12-09
KernelLogRecord halt(std::uint64_t t)
{
    return {t, "brcmfmac: brcmf_sdio_dpc: failed backplane access over SDIO, halting operation"};
}
KernelLogRecord card_detected(std::uint64_t t)
{
    return {t, "mmc1: new high speed SDIO card at address 0001"};
}
KernelLogRecord other(std::uint64_t t) { return {t, "brcmfmac: brcmf_sdio_txfail: sdio error"}; }

// started 1000 s into the boot, so records before that are from before jaiabot_health started
WifiChipWatchdog watchdog(int max_resets = 3) { return {max_resets, 120 * second, 1000 * second}; }
} // namespace

BOOST_AUTO_TEST_CASE(ParsesTimestampAndFirstLine)
{
    auto record =
        parse_kmsg_record("6,17,4834716552,-;wlan0: link up\n SUBSYSTEM=net\n DEVICE=n3\n");
    BOOST_REQUIRE(record);
    BOOST_CHECK_EQUAL(record->timestamp_us, 4834716552u);
    BOOST_CHECK_EQUAL(record->message, "wlan0: link up");
}

BOOST_AUTO_TEST_CASE(MalformedRecordIsNone)
{
    BOOST_CHECK(!parse_kmsg_record("no header here"));
    BOOST_CHECK(!parse_kmsg_record("6,17,notanumber,-;text\n"));
    BOOST_CHECK(!parse_kmsg_record("6,17;text\n"));
}

BOOST_AUTO_TEST_CASE(HaltResets)
{
    auto w = watchdog();
    w.process(halt(1010 * second));
    BOOST_CHECK(w.should_reset(1011 * second));
    BOOST_CHECK_EQUAL(w.halts(), 1);
}

BOOST_AUTO_TEST_CASE(OtherMessagesDoNot)
{
    auto w = watchdog();
    w.process(other(1010 * second));
    w.process(card_detected(1011 * second));
    BOOST_CHECK(!w.should_reset(1012 * second));
    BOOST_CHECK_EQUAL(w.halts(), 0);
}

BOOST_AUTO_TEST_CASE(OneResetAtATime)
{
    auto w = watchdog();
    w.process(halt(1010 * second));
    w.reset_started(1011 * second);
    BOOST_CHECK(!w.should_reset(2000 * second));
}

BOOST_AUTO_TEST_CASE(CardDetectedAfterTheResetEndsIt)
{
    auto w = watchdog();
    w.process(halt(1010 * second));
    w.reset_started(1011 * second);
    // unbinding can log another halt before the card comes back
    w.process(halt(1012 * second));
    w.process(card_detected(1014 * second));
    w.reset_finished();
    BOOST_CHECK(!w.should_reset(2000 * second));
    BOOST_CHECK(!w.gave_up());
    BOOST_CHECK_EQUAL(w.resets(), 1);
}

BOOST_AUTO_TEST_CASE(ResetThatDoesNotBringTheCardBackIsRetried)
{
    auto w = watchdog();
    w.process(halt(1010 * second));
    w.reset_started(1011 * second);
    w.reset_finished();
    BOOST_CHECK(!w.should_reset(1100 * second));
    BOOST_CHECK(w.should_reset(1131 * second));
}

BOOST_AUTO_TEST_CASE(HaltSoonAfterAResetWaitsForTheInterval)
{
    auto w = watchdog();
    w.process(halt(1010 * second));
    w.reset_started(1011 * second);
    w.process(card_detected(1014 * second));
    w.reset_finished();
    w.process(halt(1030 * second));
    BOOST_CHECK(!w.should_reset(1030 * second));
    BOOST_CHECK(w.should_reset(1131 * second));
}

BOOST_AUTO_TEST_CASE(GivesUpAfterMaxResets)
{
    auto w = watchdog(2);
    for (std::uint64_t t : {1010, 1200})
    {
        w.process(halt(t * second));
        w.reset_started((t + 1) * second);
        w.process(card_detected((t + 4) * second));
        w.reset_finished();
    }
    w.process(halt(1500 * second));
    BOOST_CHECK(!w.should_reset(1500 * second));
    BOOST_CHECK(w.gave_up());
    BOOST_CHECK_EQUAL(w.halts(), 3);
}

BOOST_AUTO_TEST_CASE(ZeroMaxResetsOnlyCountsHalts)
{
    auto w = watchdog(0);
    w.process(halt(1010 * second));
    BOOST_CHECK(!w.should_reset(1011 * second));
    BOOST_CHECK_EQUAL(w.halts(), 1);
}

BOOST_AUTO_TEST_CASE(RestartCountsResetsFromTheKernelLog)
{
    auto w = watchdog(2);
    w.process(halt(100 * second));
    w.process(card_detected(104 * second));
    BOOST_CHECK_EQUAL(w.halts(), 1);
    BOOST_CHECK_EQUAL(w.resets(), 1);
    BOOST_CHECK(!w.should_reset(1000 * second));

    w.process(halt(1010 * second));
    BOOST_CHECK(w.should_reset(1010 * second));
    w.reset_started(1010 * second);
    w.process(card_detected(1013 * second));
    w.reset_finished();
    w.process(halt(1200 * second));
    BOOST_CHECK(w.gave_up());
}

BOOST_AUTO_TEST_CASE(RestartResetsAChipLeftHalted)
{
    // e.g. the last jaiabot_health stopped before its reset brought the card back
    auto w = watchdog();
    w.process(halt(100 * second));
    BOOST_CHECK(w.should_reset(1000 * second));
}

BOOST_AUTO_TEST_CASE(BootDetectionIsNotAReset)
{
    auto w = watchdog();
    w.process(card_detected(5 * second));
    BOOST_CHECK_EQUAL(w.resets(), 0);
}
