import cloneDeep from "lodash/cloneDeep";

import Mission from "../../data/mission_set/mission";
import { jaiaGlobal } from "../../data/jaia_global/jaia-global";
import { missionSet } from "../../data/mission_set/mission-set";
import { missionsManager } from "../../data/missions_manager/missions-manager";

import { missionLayer } from "../../openlayers/layers/vector/mission-layer";
import { NodeTypes } from "../../types/jaia-system-types";
import { JaiaAction, JaiaContextType } from "../../types/context-types";
import { clampSpeed } from "../../utils/input";
import { DEFAULT_SPEED, UNASSIGNED_ID } from "../../utils/constants";
import { JaiaActions } from "../jaia-actions";
import { syncOpenLayers } from "./handler-utils";

/**
 * Makes a call to add a new, default mission to the data model
 *
 * @param {JaiaContextType} mutableState State object ref for making modifications
 * @returns {JaiaContextType} Updated mutable state object
 *
 * @notes
 * Implement auto scroll to bottom of missions panel
 */
export function handleAddMission(mutableState: JaiaContextType, action?: JaiaAction) {
    if (action?.newSet) startMissionSet(mutableState);
    mutableState.missionSetHidden = false;
    jaiaGlobal.setSelectedNode({ type: NodeTypes.NONE, id: UNASSIGNED_ID });
    mutableState.visibleDetails = NodeTypes.NONE;
    const newMission = new Mission();
    const newMissionID = missionSet.addMission(newMission);

    mutableState.missionAccordionStates[newMissionID] = true;

    syncOpenLayers();

    return mutableState;
}

/**
 * Makes a call to remove a mission and its assignment
 *
 * @param {JaiaContextType} mutableState State object ref for making modifications
 * @param {JaiaAction} action Includes missionID of mission to delete
 * @returns {JaiaContextType} Updated mutable state object
 */
export function handleDeleteMission(mutableState: JaiaContextType, action: JaiaAction) {
    missionSet.deleteMission(action.missionID);
    missionsManager.removeAssignment(action.missionID);
    missionLayer.updateFeatures();
    return mutableState;
}

/**
 * Makes a call to duplicate a mission
 *
 * @param {JaiaContextType} mutableState State object ref for making modifications
 * @param {JaiaAction} action Includes missionID of mission to duplicate
 * @returns {JaiaContextType} Updated mutable state object
 */
export function handleDuplicateMission(mutableState: JaiaContextType, action: JaiaAction) {
    jaiaGlobal.setSelectedNode({ type: NodeTypes.NONE, id: UNASSIGNED_ID });
    mutableState.visibleDetails = NodeTypes.NONE;

    // Create a complete clone of the existing mission
    const missionCopy = cloneDeep(missionSet.getMission(action.missionID));
    const newMissionID = missionSet.addMission(missionCopy);

    mutableState.missionAccordionStates[newMissionID] = true;

    syncOpenLayers();
    return mutableState;
}

/**
 * Makes a call to remove all missions and assignments
 *
 * @param {JaiaContextType} mutableState State object ref for making modifications
 * @returns {JaiaContextType} Updated mutable state object
 */
export function handleDeleteAllMissions(mutableState: JaiaContextType) {
    missionSet.deleteAllMissions();
    missionsManager.clear();
    mutableState.missionAccordionStates = {};
    missionLayer.updateFeatures();
    return mutableState;
}

/**
 * Makes a call to assign a Bot to a mission
 *
 * @param {JaiaContextType} mutableState State object ref for making modifications
 * @param {JaiaAction} action Includes botID and missionID to assign
 * @returns {JaiaContextType} Updated mutable state object
 */
export function handleAssignMission(mutableState: JaiaContextType, action: JaiaAction) {
    if (action.type === JaiaActions.TOGGLE_MISSION_BOT) {
        missionsManager.toggleAssignment(action.botID, action.missionID);
    } else {
        missionsManager.assign(action.botID, action.missionID);
    }

    missionLayer.updateFeatures();

    return mutableState;
}

/**
 * Makes a call to auto assign Bots to missions
 *
 * @param {JaiaContextType} mutableState State object ref for making modifications
 * @returns {JaiaContextType} Updated mutable state object
 */
export function handleAutoAssignMissions(mutableState: JaiaContextType) {
    missionsManager.autoAssign();

    missionLayer.updateFeatures();

    return mutableState;
}

/**
 * Makes a call update the mission speeds
 *
 * @param {JaiaContextType} mutableState State object ref for making modifications
 * @param {JaiaAction} action Includes missionSpeeds
 * @returns {JaiaContextType} Updated mutable state object
 */
export function handleChangeMissionSpeeds(mutableState: JaiaContextType, action: JaiaAction) {
    if (action.missionID === undefined) {
        missionSet.setMissionSpeeds(action.missionSpeeds);
    } else {
        const mission = missionSet.getMission(action.missionID);
        const speed = clampSpeed(action.missionSpeeds.transit);
        mission.setTransitSpeed(speed);
        mission.setStationkeepSpeed(speed);
    }
    return mutableState;
}

/**
 * Makes a call update the mission repeats
 *
 * @param {JaiaContextType} mutableState State object ref for making modifications
 * @param {JaiaAction} action Includes mission ID and number of repeats
 * @returns {JaiaContextType} Updated mutable state object
 */
export function handleChangeMissionRepeats(mutableState: JaiaContextType, action: JaiaAction) {
    missionSet.getMission(action.missionID).setRepeats(action.missionRepeats);
    return mutableState;
}

/**
 * Makes a call update the mission set name
 *
 * @param {JaiaContextType} mutableState State object ref for making modifications
 * @param {JaiaAction} action Includes mission set name
 * @returns {JaiaContextType} Updated mutable state object
 */
export function handleChangeMissionSetName(mutableState: JaiaContextType, action: JaiaAction) {
    missionSet.setName(action.missionSetName);
    return mutableState;
}

function resetMissionSelection(state: JaiaContextType) {
    state.missionAccordionStates = {};
    state.rerouteReport = null;
    jaiaGlobal.resetSelectedWaypoint();
    jaiaGlobal.setRoutingTarget({ kind: "missionSet" });
}

function keepActiveSet(state: JaiaContextType) {
    if (missionSet.getMissions().size) {
        const plan = missionSet.captureSnapshot();
        plan.missionIDInEditMode = UNASSIGNED_ID;
        const sets = [...(state.inactiveMissionSets ?? [])];
        sets.splice(state.activeSetIndex ?? 0, 0, {
            plan,
            assignments: missionsManager.captureSnapshot(),
            hidden: state.missionSetHidden,
        });
        state.inactiveMissionSets = sets;
    }
    state.activeSetIndex = 0;
    state.missionSetHidden = false;
    resetMissionSelection(state);
}

export function startMissionSet(state: JaiaContextType) {
    keepActiveSet(state);
    missionSet.deleteAllMissions();
    missionSet.setMissionSpeeds({ transit: DEFAULT_SPEED, stationkeep_outer: DEFAULT_SPEED });
    missionsManager.clear();
    const names = new Set(state.inactiveMissionSets?.map((set) => set.plan.name));
    let index = 1;
    while (names.has("Set " + index)) index++;
    missionSet.setName("Set " + index);
}

export function handleActivateMissionSet(state: JaiaContextType, action: JaiaAction) {
    const target = action.inactiveSet;
    if (!state.inactiveMissionSets?.includes(target)) return state;
    keepActiveSet(state);
    state.activeSetIndex = state.inactiveMissionSets.indexOf(target);
    state.inactiveMissionSets = state.inactiveMissionSets.filter((set) => set !== target);
    missionSet.restoreFromSnapshot(target.plan);
    missionsManager.restoreFromSnapshot(target.assignments);
    missionLayer.updateFeatures();
    return state;
}

export function handleToggleSetVisibility(state: JaiaContextType, action: JaiaAction) {
    if (action.inactiveSet) {
        state.inactiveMissionSets = state.inactiveMissionSets.map((set) =>
            set === action.inactiveSet ? { ...set, hidden: !set.hidden } : set,
        );
    } else {
        state.missionSetHidden = !state.missionSetHidden;
        if (state.missionSetHidden) {
            missionSet.setMissionIDInEditMode(UNASSIGNED_ID);
            jaiaGlobal.resetSelectedWaypoint();
        }
    }
    return state;
}

export function handleRemoveMissionSet(state: JaiaContextType, action: JaiaAction) {
    if (action.inactiveSet) {
        const index = state.inactiveMissionSets.indexOf(action.inactiveSet);
        if (index >= 0 && index < state.activeSetIndex) state.activeSetIndex--;
        state.inactiveMissionSets = state.inactiveMissionSets.filter(
            (set) => set !== action.inactiveSet,
        );
        return state;
    }
    resetMissionSelection(state);
    return handleDeleteAllMissions(state);
}

export function handleLoadMissionSet(state: JaiaContextType, action: JaiaAction) {
    const snapshot = action.missionSetSnapshot;
    if (action.newSet) keepActiveSet(state);
    else resetMissionSelection(state);
    missionsManager.clear();
    missionSet.restoreFromSnapshot({
        ...snapshot,
        speeds: action.newSet
            ? { ...snapshot.speeds, stationkeep_outer: snapshot.speeds.transit }
            : snapshot.speeds,
        missions: snapshot.missions.map(([, mission], i) => [i + 1, mission]),
        nextMissionID: snapshot.missions.length + 1,
        missionIDInEditMode: UNASSIGNED_ID,
    });
    missionSet.getMissions().forEach((mission, id) => {
        mission.setMissionID(id);
        if (action.newSet) {
            mission.resetGhostParameters();
            mission.setStationkeepSpeed(clampSpeed(mission.getTransitSpeed()));
        }
    });
    missionsManager.autoAssign();
    missionLayer.updateFeatures();
    return state;
}
