#ifndef JAIABOT_UTILS_TASK_PACKET_FILE_H
#define JAIABOT_UTILS_TASK_PACKET_FILE_H

#include <string>

#include <goby/time/convert.h>
#include <goby/time/system_clock.h>

namespace jaiabot
{
namespace utils
{
/// \brief Name of the file that holds the task packets a bot logs from time (written in UTC)
/// until its next data offload
inline std::string task_packet_file_name(const std::string& platform,
                                         goby::time::SystemClock::time_point time)
{
    return platform + "_" + goby::time::file_str(time) + ".taskpacket";
}

} // namespace utils
} // namespace jaiabot

#endif
