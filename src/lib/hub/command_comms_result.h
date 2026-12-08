#ifndef JAIABOT_SRC_LIB_HUB_COMMAND_COMMS_RESULT_H
#define JAIABOT_SRC_LIB_HUB_COMMAND_COMMS_RESULT_H

#include "jaiabot/messages/jaia_dccl.pb.h"

namespace jaiabot
{
namespace hub
{
/// \return the result as relayed to other hubs: they only need which command it was for, and
/// DCCL would silently cut a mission plan to its first 10 goals
inline protobuf::CommandCommsResult result_for_other_hubs(protobuf::CommandCommsResult result)
{
    result.mutable_orig_command()->clear_command_data();
    return result;
}

} // namespace hub
} // namespace jaiabot

#endif
