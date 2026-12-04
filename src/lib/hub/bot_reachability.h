#ifndef JAIABOT_SRC_LIB_HUB_BOT_REACHABILITY_H
#define JAIABOT_SRC_LIB_HUB_BOT_REACHABILITY_H

#include <chrono>
#include <map>
#include <optional>
#include <set>
#include <vector>

namespace jaiabot
{
namespace hub
{
/// \brief Which bots this hub can reach over the fleet's wireless network, from its checks of each
/// bot's SSH port, and which bots are due a check
class BotReachability
{
  public:
    using Clock = std::chrono::steady_clock;

    struct Config
    {
        /// a bot is reachable this long after a check of it succeeded
        Clock::duration freshness{std::chrono::seconds(10)};
        /// every known bot is checked this often
        Clock::duration routine_interval{std::chrono::seconds(10)};
        /// a bot with work waiting on it that isn't reachable is checked this often
        Clock::duration waiting_interval{std::chrono::seconds(2)};
        /// every known bot is reachable, with no checks (simulation on one machine)
        bool always_reachable{false};
    };

    explicit BotReachability(Config cfg) : cfg_(cfg) {}

    void add_bot(int bot_id) { bots_[bot_id]; }

    /// \brief Check the bot as soon as it may be checked, if it isn't reachable already
    void check_soon(int bot_id) { bots_[bot_id].soon = true; }

    /// \brief The bots to check now, each in progress until finished()
    /// \param work_waiting bots with work waiting on this hub reaching them
    std::vector<int> start_checks(Clock::time_point now, const std::set<int>& work_waiting = {})
    {
        if (cfg_.always_reachable)
            return {};

        for (int bot_id : work_waiting) add_bot(bot_id);

        std::vector<int> to_check;
        for (auto& [bot_id, bot] : bots_)
        {
            if (bot.in_progress)
                continue;

            const bool wanted = bot.soon || work_waiting.count(bot_id);
            const bool fresh = is_fresh(bot, now);
            const auto since_attempt =
                bot.last_attempt ? now - *bot.last_attempt : Clock::duration::max();

            if (wanted && fresh)
                bot.soon = false;

            if ((wanted && !fresh && since_attempt >= cfg_.waiting_interval) ||
                since_attempt >= cfg_.routine_interval)
            {
                bot.in_progress = true;
                bot.soon = false;
                bot.last_attempt = now;
                to_check.push_back(bot_id);
            }
        }
        return to_check;
    }

    void finished(int bot_id, bool reached, Clock::time_point now)
    {
        auto& bot = bots_[bot_id];
        bot.in_progress = false;
        if (reached)
            bot.last_success = now;
    }

    bool reachable(int bot_id, Clock::time_point now) const
    {
        if (cfg_.always_reachable)
            return true;
        auto it = bots_.find(bot_id);
        return it != bots_.end() && is_fresh(it->second, now);
    }

    /// \brief Each bot this hub has ever reached, with the time since its last successful check
    std::map<int, Clock::duration> last_reached(Clock::time_point now) const
    {
        std::map<int, Clock::duration> ages;
        for (const auto& [bot_id, bot] : bots_)
        {
            if (cfg_.always_reachable)
                ages[bot_id] = Clock::duration::zero();
            else if (bot.last_success)
                ages[bot_id] = now - *bot.last_success;
        }
        return ages;
    }

  private:
    struct Bot
    {
        std::optional<Clock::time_point> last_attempt;
        std::optional<Clock::time_point> last_success;
        bool in_progress{false};
        bool soon{false};
    };

    bool is_fresh(const Bot& bot, Clock::time_point now) const
    {
        return bot.last_success && now - *bot.last_success <= cfg_.freshness;
    }

    Config cfg_;
    std::map<int, Bot> bots_;
};

} // namespace hub
} // namespace jaiabot

#endif
