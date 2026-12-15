import { HealthState } from "@proto/goby/middleware/protobuf/coroner";
import { MissionState } from "@proto/jaiabot/messages/mission";
import Bot from "../../data/bots/bot";
import Hub from "../../data/hubs/hub";

export const healthLabels = {
    [HealthState.HEALTH__OK]: { label: "Healthy", level: 0 },
    [HealthState.HEALTH__DEGRADED]: { label: "Degraded", level: 1 },
    [HealthState.HEALTH__FAILED]: { label: "Failed", level: 2 },
};

export function nodeStatus(node: Bot | Hub) {
    if (node.isCommsDropped()) return "Disconnected";
    return healthLabels[node.getHealthState()]?.label ?? "Unknown";
}

export function botActivity(bot: Bot) {
    if (bot.isCommsDropped()) return "Offline";
    const state = bot.getMissionStatus()?.missionState;
    switch (state) {
        case MissionState.PRE_DEPLOYMENT__STARTING_UP:
            return "Startup";
        case MissionState.PRE_DEPLOYMENT__SELF_TEST:
            return "Testing";
        case MissionState.PRE_DEPLOYMENT__WAIT_FOR_MISSION_PLAN:
        case MissionState.PRE_DEPLOYMENT__READY:
            return "Ready";
        case MissionState.PRE_DEPLOYMENT__IDLE:
        case MissionState.POST_DEPLOYMENT__IDLE:
            return "Idle";
        case MissionState.PRE_DEPLOYMENT__FAILED:
            return "Failed";
        case MissionState.POST_DEPLOYMENT__FAILED:
            return "Offload failed";
        case MissionState.IN_MISSION__UNDERWAY__RECOVERY__STOPPED:
            return "Pick up";
        case MissionState.IN_MISSION__UNDERWAY__ABORT:
            return "Abort";
        case MissionState.POST_DEPLOYMENT__RECOVERED:
            return "Waiting";
        case MissionState.POST_DEPLOYMENT__DATA_OFFLOAD:
            return "Offload";
        case MissionState.POST_DEPLOYMENT__SHUTTING_DOWN:
            return "Stopping";
    }
    if (state?.includes("__RECOVERY__")) return "Return";
    if (state?.includes("__REMOTE_CONTROL__")) return "Remote";
    if (state?.startsWith("IN_MISSION__PAUSE__")) return "Paused";
    if (state?.startsWith("IN_MISSION__")) return "Active";
    return "—";
}
