#ifndef JAIABOT_UTILS_CPU_PRESSURE_H
#define JAIABOT_UTILS_CPU_PRESSURE_H

#include <istream>
#include <sstream>
#include <string>

#include <boost/optional.hpp>

namespace jaiabot
{
namespace utils
{
// Percentages of wall time that at least one task was stalled waiting on the resource
struct CPUPressureAverages
{
    float avg10{0};
    float avg60{0};
    float avg300{0};
};

// Parses the "some" line of the Linux CPU pressure (PSI) file, /proc/pressure/cpu
inline boost::optional<CPUPressureAverages> parse_cpu_pressure_some(std::istream& is)
{
    std::string line;
    while (std::getline(is, line))
    {
        std::istringstream line_ss(line);
        std::string kind;
        line_ss >> kind;
        if (kind != "some")
            continue;

        CPUPressureAverages averages;
        bool has_avg10 = false, has_avg60 = false, has_avg300 = false;
        std::string field;
        while (line_ss >> field)
        {
            auto eq = field.find('=');
            if (eq == std::string::npos)
                continue;
            const auto key = field.substr(0, eq);
            float value = 0;
            try
            {
                value = std::stof(field.substr(eq + 1));
            }
            catch (const std::exception&)
            {
                return boost::none;
            }

            if (key == "avg10")
            {
                averages.avg10 = value;
                has_avg10 = true;
            }
            else if (key == "avg60")
            {
                averages.avg60 = value;
                has_avg60 = true;
            }
            else if (key == "avg300")
            {
                averages.avg300 = value;
                has_avg300 = true;
            }
        }

        if (has_avg10 && has_avg60 && has_avg300)
            return averages;
        return boost::none;
    }
    return boost::none;
}

} // namespace utils
} // namespace jaiabot

#endif
