import { bots } from "../bots/bots";
import { missionSet } from "../mission_set/mission-set";
import { UNASSIGNED_ID } from "../../utils/constants";
import { convertMicrosecondsToSeconds } from "../../shared/Utilities";

export interface MissionsManagerSnapshot {
    botsToMissions: Map<number, number>;
}

export class MissionsManager {
    private botsToMissions = new Map<number, number>();
    readonly STATUS_AGE_MAX_SECONDS = 30;

    getMissionID(botID: number) {
        return this.botsToMissions.get(botID) ?? UNASSIGNED_ID;
    }

    getBotIDs(missionID: number) {
        const ids: number[] = [];
        for (const [bot, mission] of this.botsToMissions) {
            if (mission === missionID) ids.push(bot);
        }
        return ids.sort((a, b) => a - b);
    }

    getBotID(missionID: number) {
        return this.getBotIDs(missionID)[0] ?? UNASSIGNED_ID;
    }

    assignmentLabel(missionID: number) {
        const ids = this.getBotIDs(missionID);
        if (!ids.length) return "Unassigned";
        return (ids.length === 1 ? "Bot " : "Bots ") + ids.join(", ");
    }

    assign(botID: number, missionID: number) {
        this.removeAssignment(missionID);
        if (botID !== UNASSIGNED_ID) this.botsToMissions.set(botID, missionID);
    }

    toggleAssignment(botID: number, missionID: number) {
        const current = this.getMissionID(botID);
        if (current === missionID) this.botsToMissions.delete(botID);
        else if (current === UNASSIGNED_ID) this.botsToMissions.set(botID, missionID);
    }

    autoAssign() {
        for (const missionID of missionSet.getMissions().keys()) {
            if (this.getBotID(missionID) !== UNASSIGNED_ID) continue;
            const botID = this.getNextAvailableBotID();
            if (botID === UNASSIGNED_ID) break;
            this.assign(botID, missionID);
        }
    }

    unassignAll() {
        this.clear();
    }

    getNextAvailableBotID() {
        for (const [botID, bot] of bots.getBots()) {
            if (
                this.getMissionID(botID) === UNASSIGNED_ID &&
                convertMicrosecondsToSeconds(bot.getStatusAge()) < this.STATUS_AGE_MAX_SECONDS
            )
                return botID;
        }
        return UNASSIGNED_ID;
    }

    removeAssignment(missionID: number) {
        for (const id of this.getBotIDs(missionID)) this.botsToMissions.delete(id);
    }

    clear() {
        this.botsToMissions.clear();
    }

    captureSnapshot(): MissionsManagerSnapshot {
        return { botsToMissions: new Map(this.botsToMissions) };
    }

    restoreFromSnapshot(snapshot: MissionsManagerSnapshot) {
        this.botsToMissions = new Map(snapshot.botsToMissions);
    }
}

export const missionsManager = new MissionsManager();
