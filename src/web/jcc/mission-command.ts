import { Command, Command_CommandType } from "@proto/jaiabot/messages/jaia_dccl";
import { JaiaContextType } from "../types/context-types";
import { DisabledCodes } from "../components/__buttons__/disabled-codes";
import { startReadiness, stopReadiness } from "../components/__buttons__/mission-readiness";
import { describeRouteWarning } from "../components/__buttons__/route-warnings";
import { buildZoneGeometry } from "../utils/routing/router";
import { getRouteWarnings } from "../utils/routing/routing-status";
import { isCommandAvailable } from "../utils/commands";
import { MIN_BATTERY_PERCENT } from "../utils/constants";
import { OffloadAction, offloadRows } from "./offload";

export type MissionAction = "Start" | "Stop" | OffloadAction;

export interface CommandTarget {
    id: number;
    detail: string;
    needsActivation?: boolean;
    warnings?: string[];
    override?: boolean;
    command?: Command;
}

export function reviewTargets(
    context: JaiaContextType,
    action: MissionAction,
    botID?: number,
    ids?: number[],
) {
    const individual = botID !== undefined;
    const offloads = action === "Offload" || action === "Retry" ? offloadRows(context) : undefined;
    const geometry =
        action === "Start" ? buildZoneGeometry(context.exclusionZoneSet.getZones()) : undefined;

    function reviewBot(id: number): CommandTarget {
        const bot = context.bots.getBot(id);
        if (!bot) return { id, detail: "Bot unavailable" };
        if (offloads) {
            const row = offloads.get(id);
            const type =
                action === "Retry"
                    ? Command_CommandType.RETRY_DATA_OFFLOAD
                    : Command_CommandType.RECOVERED;
            return {
                id,
                detail: row.detail,
                command: row.action === action ? { bot_id: id, type } : undefined,
            };
        }
        const missionID = context.missionsManager.getMissionID(id);
        const code =
            action === "Start"
                ? startReadiness(bot, missionID)
                : stopReadiness(bot, individual ? "individual" : "fleet");

        if (code === DisabledCodes.NO_COMMS) return { id, detail: "No contact with hub" };
        if (code === DisabledCodes.MISSION_STATE) {
            if (action === "Stop") return { id, detail: "No active mission to stop" };
            const canActivate = isCommandAvailable(
                Command_CommandType.ACTIVATE,
                bot.getMissionStatus().missionState,
            );
            return canActivate
                ? { id, detail: "Needs activation", needsActivation: true }
                : { id, detail: "Not ready for a mission" };
        }
        if (action === "Stop") {
            return {
                id,
                detail: "In mission",
                warnings: bot.isCommsDropped()
                    ? ["No contact with hub. Delivery is uncertain."]
                    : [],
                command: { bot_id: id, type: Command_CommandType.STOP },
            };
        }

        const mission = context.missionSet.getMission(missionID);
        if (!mission || code === DisabledCodes.NO_MISSION)
            return { id, detail: "No mission assigned" };
        if (!mission.getWaypoints().length)
            return { id, detail: `Mission ${missionID} has no waypoints` };
        const override = code === DisabledCodes.LOW_BATTERY;
        const battery = `Battery below ${MIN_BATTERY_PERCENT}%`;
        if (override && !individual) return { id, detail: battery };

        const warnings = getRouteWarnings(mission, bot.getLocation(), geometry).map((warning) =>
            describeRouteWarning(warning, id, missionID),
        );
        if (override) warnings.unshift(battery);
        if (stopReadiness(bot, "individual") === DisabledCodes.NONE) {
            warnings.push("Starting will replace the current mission.");
        }
        return {
            id,
            detail: `Mission ${missionID}`,
            warnings,
            override,
            command: {
                bot_id: id,
                type: Command_CommandType.MISSION_PLAN,
                plan: mission.packageMissionForHub(context.missionSet.getName()),
            },
        };
    }

    const targets = individual ? [botID] : (ids ?? [...context.bots.getBots().keys()]);
    return targets.map(reviewBot);
}
