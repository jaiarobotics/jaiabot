#ifndef JAIABOT_UTILS_SPIKE_FILTER_H
#define JAIABOT_UTILS_SPIKE_FILTER_H

#include <cmath>
#include <optional>

namespace jaiabot
{
namespace utils
{

/// \brief Rejects a reading that jumps more than max_step from the last accepted one, until the
/// next reading confirms the jump. A max_step of 0 or less accepts everything.
class SpikeFilter
{
  public:
    explicit SpikeFilter(double max_step) : max_step_(max_step) {}

    bool accept(double value)
    {
        if (max_step_ <= 0 || !last_accepted_ || near(value, *last_accepted_) ||
            (unconfirmed_ && near(value, *unconfirmed_)))
        {
            last_accepted_ = value;
            unconfirmed_.reset();
            return true;
        }

        unconfirmed_ = value;
        return false;
    }

  private:
    bool near(double a, double b) const { return std::abs(a - b) <= max_step_; }

    double max_step_;
    std::optional<double> last_accepted_;
    std::optional<double> unconfirmed_;
};

} // namespace utils
} // namespace jaiabot

#endif
