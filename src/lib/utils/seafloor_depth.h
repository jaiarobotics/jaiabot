#ifndef JAIABOT_UTILS_SEAFLOOR_DEPTH_H
#define JAIABOT_UTILS_SEAFLOOR_DEPTH_H

#include <algorithm>
#include <stdexcept>
#include <vector>

namespace jaiabot
{
namespace utils
{

/// \brief Seafloor depth from the depths read while bottoming was being detected
///
/// Averages only the samples within band of the deepest one: a bot that rises off the
/// seafloor before bottoming is declared was only on the bottom for the first few samples.
template <typename Quantity>
Quantity seafloor_depth(const std::vector<Quantity>& depths, const Quantity& band)
{
    if (depths.empty())
        throw std::invalid_argument("seafloor_depth needs at least one depth");

    const Quantity deepest = *std::max_element(depths.begin(), depths.end());

    Quantity sum = Quantity::from_value(0);
    int count = 0;
    for (const auto& depth : depths)
    {
        if (depth >= deepest - band)
        {
            sum += depth;
            ++count;
        }
    }
    return sum / static_cast<typename Quantity::value_type>(count);
}

} // namespace utils
} // namespace jaiabot

#endif
