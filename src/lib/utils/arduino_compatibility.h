#ifndef JAIABOT_UTILS_ARDUINO_COMPATIBILITY_H
#define JAIABOT_UTILS_ARDUINO_COMPATIBILITY_H

#include <algorithm>
#include <cstdint>
#include <map>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

namespace jaiabot
{
namespace utils
{
/// Arduino version -> the jaiabot versions (from, to) it works with; an empty string leaves
/// that end of the range open
using ArduinoVersionTable = std::map<std::uint32_t, std::pair<std::string, std::string>>;

struct ArduinoLink
{
    bool connected{false};
    bool compatible{false};
};

inline std::vector<int> split_version(const std::string& version)
{
    std::vector<int> components;
    std::istringstream ss(version);
    std::string component;

    while (getline(ss, component, '.')) { components.push_back(std::stoi(component)); }

    return components;
}

/// \brief Compares major.minor.patch versions (ex: 1.1.1 <= 1.2.1); an empty version
/// compares true
inline bool is_version_less_than_or_equal(const std::string& version1, const std::string& version2)
{
    if (version1 == "" || version2 == "")
        return true;

    std::vector<int> v1 = split_version(version1);
    std::vector<int> v2 = split_version(version2);

    size_t min_size = std::min(v1.size(), v2.size());

    for (size_t i = 0; i < min_size; ++i)
    {
        if (v1[i] < v2[i])
            return true;
        else if (v1[i] > v2[i])
            return false;
    }

    return v1.size() == v2.size();
}

inline bool is_arduino_compatible(const ArduinoVersionTable& table, std::uint32_t arduino_version,
                                  const std::string& app_version)
{
    const auto row = table.find(arduino_version);
    return row != table.end() && is_version_less_than_or_equal(row->second.first, app_version) &&
           is_version_less_than_or_equal(app_version, row->second.second);
}

/// \brief State of the link once the Arduino has responded with arduino_version
///
/// Any response shows that the Arduino is connected; whether jaiabot can use it depends on
/// its version alone.
inline ArduinoLink arduino_link_after_response(ArduinoLink link, const ArduinoVersionTable& table,
                                               std::uint32_t arduino_version,
                                               const std::string& app_version)
{
    link.connected = true;
    if (!link.compatible)
        link.compatible = is_arduino_compatible(table, arduino_version, app_version);
    return link;
}

} // namespace utils
} // namespace jaiabot

#endif
