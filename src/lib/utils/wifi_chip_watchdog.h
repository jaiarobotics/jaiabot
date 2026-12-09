#ifndef JAIABOT_UTILS_WIFI_CHIP_WATCHDOG_H
#define JAIABOT_UTILS_WIFI_CHIP_WATCHDOG_H

#include <cstdint>
#include <sstream>
#include <string>

#include <boost/optional.hpp>

namespace jaiabot
{
namespace utils
{
struct KernelLogRecord
{
    std::uint64_t timestamp_us{0}; // since boot
    std::string message;
};

// Parses one /dev/kmsg record: "priority,sequence,timestamp_us,flags;message\n", optionally
// followed by " KEY=value" lines
inline boost::optional<KernelLogRecord> parse_kmsg_record(const std::string& record)
{
    const auto semicolon = record.find(';');
    if (semicolon == std::string::npos)
        return boost::none;

    std::istringstream prefix(record.substr(0, semicolon));
    std::string priority, sequence, timestamp;
    if (!std::getline(prefix, priority, ',') || !std::getline(prefix, sequence, ',') ||
        !std::getline(prefix, timestamp, ','))
        return boost::none;

    KernelLogRecord parsed;
    try
    {
        std::size_t used = 0;
        parsed.timestamp_us = std::stoull(timestamp, &used);
        if (used != timestamp.size())
            return boost::none;
    }
    catch (const std::exception&)
    {
        return boost::none;
    }

    const auto end = record.find('\n', semicolon + 1);
    parsed.message = record.substr(semicolon + 1, end == std::string::npos ? std::string::npos
                                                                           : end - semicolon - 1);
    return parsed;
}

// Decides when to reset a Wi-Fi chip that brcmfmac has halted over SDIO. Fed the kernel log from
// the start of the boot, so a restarted jaiabot_health picks up where the last one left off.
class WifiChipWatchdog
{
  public:
    WifiChipWatchdog(int max_resets, std::uint64_t min_interval_us, std::uint64_t started_us)
        : max_resets_(max_resets), min_interval_us_(min_interval_us), started_us_(started_us)
    {
    }

    static bool is_halt(const std::string& message)
    {
        return message.find("failed backplane access over SDIO, halting operation") !=
               std::string::npos;
    }

    // e.g. "mmc1: new high speed SDIO card at address 0001", logged when a reset brings it back
    static bool is_card_detected(const std::string& message)
    {
        return message.find(": new ") != std::string::npos &&
               message.find("SDIO card at address") != std::string::npos;
    }

    void process(const KernelLogRecord& record)
    {
        if (is_halt(record.message))
        {
            ++halts_;
            halted_ = true;
        }
        else if (halted_ && is_card_detected(record.message))
        {
            halted_ = false;
            // our own resets are counted when they start
            if (record.timestamp_us < started_us_)
            {
                ++resets_;
                last_reset_us_ = record.timestamp_us;
            }
        }
    }

    bool should_reset(std::uint64_t now_us) const
    {
        return halted_ && !resetting_ && resets_ < max_resets_ &&
               (!last_reset_us_ || now_us >= *last_reset_us_ + min_interval_us_);
    }

    void reset_started(std::uint64_t now_us)
    {
        resetting_ = true;
        ++resets_;
        last_reset_us_ = now_us;
    }
    void reset_finished() { resetting_ = false; }

    // halted with no resets left; only a power cycle brings it back
    bool gave_up() const { return halted_ && !resetting_ && resets_ >= max_resets_; }

    int halts() const { return halts_; }
    int resets() const { return resets_; }
    int max_resets() const { return max_resets_; }

  private:
    const int max_resets_;
    const std::uint64_t min_interval_us_;
    const std::uint64_t started_us_;

    int halts_{0};
    int resets_{0};
    bool halted_{false};
    bool resetting_{false};
    boost::optional<std::uint64_t> last_reset_us_;
};

} // namespace utils
} // namespace jaiabot

#endif
