import { Command_CommandType } from "@proto/jaiabot/messages/jaia_dccl";
import Bot from "../../data/bots/bot";
import { isCommandAvailable } from "../../utils/commands";
import { MIN_BATTERY_PERCENT, UNASSIGNED_ID } from "../../utils/constants";
import { DisabledCodes } from "./disabled-codes";

export function startReadiness(bot: Bot, missionID: number) {
    if (bot.isCommsDropped()) return DisabledCodes.NO_COMMS;
    if (
        !isCommandAvailable(Command_CommandType.START_MISSION, bot.getMissionStatus().missionState)
    ) {
        return DisabledCodes.MISSION_STATE;
    }
    if (missionID === UNASSIGNED_ID) return DisabledCodes.NO_MISSION;
    if (bot.getBatteryPercent() < MIN_BATTERY_PERCENT) return DisabledCodes.LOW_BATTERY;
    return DisabledCodes.NONE;
}

export function stopReadiness(bot: Bot, scope: "fleet" | "individual") {
    if (scope === "fleet" && bot.isCommsDropped()) return DisabledCodes.NO_COMMS;
    return isCommandAvailable(Command_CommandType.STOP, bot.getMissionStatus().missionState)
        ? DisabledCodes.NONE
        : DisabledCodes.MISSION_STATE;
}
