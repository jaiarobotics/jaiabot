import { Warning } from "@proto/jaiabot/messages/health";
import { MissionState } from "@proto/jaiabot/messages/mission";

const OFFLOAD_FAILED_WARNINGS: readonly Warning[] = [
    Warning.WARNING__MISSION__DATA_OFFLOAD_FAILED,
    Warning.WARNING__MISSION__DATA_PRE_OFFLOAD_FAILED,
];

const STATES_BEFORE_OFFLOAD_COMPLETES: readonly MissionState[] = [
    MissionState.IN_MISSION__UNDERWAY__RECOVERY__STOPPED,
    MissionState.POST_DEPLOYMENT__RECOVERED,
    MissionState.POST_DEPLOYMENT__DATA_OFFLOAD,
    MissionState.POST_DEPLOYMENT__FAILED,
];

/**
 * Describes why mission data may still be on a Bot that is about to be shut down
 *
 * @param {MissionState} missionState Bot's current mission state
 * @param {Warning[]} warnings Bot's current health warnings
 * @returns {string} Message for the operator, or an empty string when no data is known to remain
 */
export function getShutdownDataWarning(missionState: MissionState, warnings: readonly Warning[]) {
    if (warnings.some((warning) => OFFLOAD_FAILED_WARNINGS.includes(warning))) {
        return "A data offload failed, so mission data is still on the Bot.";
    }
    if (STATES_BEFORE_OFFLOAD_COMPLETES.includes(missionState)) {
        return "Mission data has not been offloaded from the Bot.";
    }
    // The Bot only runs its post-offload step once the Hub reports the offload complete
    if (warnings.includes(Warning.WARNING__MISSION__DATA_POST_OFFLOAD_FAILED)) {
        return "The last data offload reached the Hub, but the Bot's cleanup afterwards failed.";
    }
    return "";
}
