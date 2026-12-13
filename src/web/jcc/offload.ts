import { Warning } from "@proto/jaiabot/messages/health";
import { Command_CommandType } from "@proto/jaiabot/messages/jaia_dccl";
import { MissionState } from "@proto/jaiabot/messages/mission";
import { JaiaContextType } from "../types/context-types";
import { isCommandAvailable } from "../utils/commands";
import { CLOUD_HUB_ID, UNASSIGNED_ID } from "../utils/constants";

export const offloadGroups = [
    "Transfers",
    "Needs attention",
    "Ready",
    "Complete",
    "Unavailable",
] as const;
export type OffloadAction = "Offload" | "Retry";

interface OffloadRow {
    id: number;
    group: (typeof offloadGroups)[number];
    detail: string;
    percent?: number;
    action?: OffloadAction;
}

export function offloadRows({ bots, hubs }: JaiaContextType) {
    const rows = new Map<number, OffloadRow>();
    const connected = Array.from(hubs.getHubs().values()).filter((hub) => !hub.isCommsDropped());

    function botRow(id: number, result?: boolean): OffloadRow {
        const bot = bots.getBot(id);
        const state = bot?.getMissionStatus()?.missionState;
        const offline = !bot || bot.isCommsDropped();
        const warnings = bot?.getWarnings() ?? [];
        if (
            result === true ||
            (result === undefined && !offline && state === MissionState.POST_DEPLOYMENT__IDLE)
        ) {
            if (warnings.includes(Warning.WARNING__MISSION__DATA_POST_OFFLOAD_FAILED))
                return {
                    id,
                    group: "Needs attention",
                    detail: "Copied, but post-offload processing failed",
                };
            return { id, group: "Complete", detail: "Copied to hub" };
        }
        if (result === false || state === MissionState.POST_DEPLOYMENT__FAILED) {
            const failed = warnings.includes(Warning.WARNING__MISSION__DATA_PRE_OFFLOAD_FAILED)
                ? "Preparation failed"
                : "Offload failed";
            const canRetry =
                !offline &&
                connected.length > 0 &&
                isCommandAvailable(Command_CommandType.RETRY_DATA_OFFLOAD, state);
            const reason = offline
                ? "Bot disconnected"
                : !connected.length
                  ? "No hub connected"
                  : "Waiting for bot status";
            return {
                id,
                group: "Needs attention",
                detail: canRetry ? failed : `${failed} · ${reason}`,
                action: canRetry ? "Retry" : undefined,
            };
        }
        if (offline) return { id, group: "Unavailable", detail: "Bot disconnected" };
        if (!connected.length) return { id, group: "Unavailable", detail: "No hub connected" };
        if (
            state === MissionState.POST_DEPLOYMENT__RECOVERED ||
            state === MissionState.POST_DEPLOYMENT__DATA_OFFLOAD
        )
            return { id, group: "Transfers", detail: "Waiting for hub status" };
        if (isCommandAvailable(Command_CommandType.RECOVERED, state))
            return { id, group: "Ready", detail: "Ready to offload", action: "Offload" };
        return {
            id,
            group: "Unavailable",
            detail: state?.startsWith("IN_MISSION__") ? "Still on mission" : "Not ready to offload",
        };
    }

    for (const hub of connected) {
        const transfer = hub.getBotOffload();
        if (!transfer) continue;
        const id = transfer.bot_id;
        const name = hub.getHubID() === CLOUD_HUB_ID ? "Cloud hub" : `Hub ${hub.getHubID()}`;
        if (id != null && id !== UNASSIGNED_ID) {
            const percent = transfer.data_offload_percentage;
            const row: OffloadRow =
                transfer.offload_succeeded == null
                    ? {
                          id,
                          group: "Transfers",
                          detail: percent === 100 ? "Finalizing" : "Transferring",
                          percent,
                      }
                    : botRow(id, transfer.offload_succeeded);
            if (row.group === "Transfers" || rows.get(id)?.group !== "Transfers") {
                rows.set(id, { ...row, detail: `${name} · ${row.detail}` });
            }
        }
        transfer.bots_pending?.forEach((pending, index) => {
            if (rows.get(pending)?.group !== "Transfers")
                rows.set(pending, {
                    id: pending,
                    group: "Transfers",
                    detail: `${name} · Queued #${index + 1}`,
                });
        });
    }

    for (const id of bots.getBots().keys()) {
        if (!rows.has(id)) rows.set(id, botRow(id));
    }
    return rows;
}
