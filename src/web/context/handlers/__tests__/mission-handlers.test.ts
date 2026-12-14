import {
    handleAddMission,
    handleDuplicateMission,
    handleActivateMissionSet,
    handleToggleSetVisibility,
    handleRemoveMissionSet,
    handleLoadMissionSet,
    handleChangeMissionSpeeds,
} from "../mission-handlers";
import { handleClickedNode } from "../selection-handlers";
import { makeMutableState, resetHandlerSingletons } from "./handler-test-utils";
import { JaiaActions } from "../../jaia-actions";
import Mission from "../../../data/mission_set/mission";
import { missionSet } from "../../../data/mission_set/mission-set";
import { jaiaGlobal } from "../../../data/jaia_global/jaia-global";
import { NodeTypes } from "../../../types/jaia-system-types";
import { JaiaContextType } from "../../../types/context-types";

function selectHub(state: JaiaContextType) {
    return handleClickedNode(state, {
        type: JaiaActions.CLICKED_NODE,
        clickedNode: { type: NodeTypes.HUB, id: 1 },
    });
}

beforeEach(() => {
    resetHandlerSingletons();
});

describe("clearing the node selection", () => {
    test("adding a mission closes the open details panel", () => {
        const state = selectHub(makeMutableState());
        expect(state.visibleDetails).toBe(NodeTypes.HUB);

        handleAddMission(state);

        expect(jaiaGlobal.getSelectedNode().type).toBe(NodeTypes.NONE);
        expect(state.visibleDetails).toBe(NodeTypes.NONE);
    });

    test("duplicating a mission closes the open details panel", () => {
        const missionID = missionSet.addMission(new Mission());
        const state = selectHub(makeMutableState());
        expect(state.visibleDetails).toBe(NodeTypes.HUB);

        handleDuplicateMission(state, { type: JaiaActions.DUPLICATE_MISSION, missionID });

        expect(jaiaGlobal.getSelectedNode().type).toBe(NodeTypes.NONE);
        expect(state.visibleDetails).toBe(NodeTypes.NONE);
    });
});

test("switching sets keeps assignments and unsaved routes separate, even with identical names", () => {
    const state = makeMutableState();
    const create = { type: JaiaActions.ADD_MISSION, newSet: true };
    handleAddMission(state, create);
    missionSet.setName("North");
    missionSet.getMission(1).addWaypoint({ lat: 41, lon: -71 });
    state.missionsManager.assign(4, 1);
    handleAddMission(state, create);
    missionSet.setName("North");
    expect(state.missionsManager.getBotID(1)).toBe(-1);
    state.missionsManager.assign(2, 1);
    const activate = () =>
        handleActivateMissionSet(state, {
            type: JaiaActions.ACTIVATE_MISSION_SET,
            inactiveSet: state.inactiveMissionSets[0],
        });
    activate();
    expect(missionSet.getMission(1).getWaypoints()).toHaveLength(1);
    expect(state.missionsManager.getBotID(1)).toBe(4);
    expect(missionSet.getMissionIDInEditMode()).toBe(-1);
    expect(state.missionAccordionStates).toEqual({});
    activate();
    expect(missionSet.getMission(1).getWaypoints()).toHaveLength(0);
    expect(state.missionsManager.getBotID(1)).toBe(2);
    handleRemoveMissionSet(state, {
        type: JaiaActions.REMOVE_MISSION_SET,
        inactiveSet: state.inactiveMissionSets[0],
    });
    expect(state.inactiveMissionSets).toHaveLength(0);
    expect(state.missionsManager.getBotID(1)).toBe(2);
});

test("loading another set and removing it leaves the previous set available, without activating it", () => {
    const state = makeMutableState();
    handleAddMission(state);
    missionSet.setName("Harbor");
    const plan = missionSet.captureSnapshot();
    plan.name = "Survey";
    plan.missions[0][1].setTransitSpeed(3);
    plan.missions[0][1].setStationkeepSpeed(1);
    handleLoadMissionSet(state, {
        type: JaiaActions.LOAD_MISSION_SET,
        newSet: true,
        missionSetSnapshot: plan,
    });
    expect(missionSet.getName()).toBe("Survey");
    expect(missionSet.getMission(1).getStationkeepSpeed()).toBe(3);
    handleRemoveMissionSet(state, { type: JaiaActions.REMOVE_MISSION_SET });
    expect(missionSet.getMissions().size).toBe(0);
    expect(state.inactiveMissionSets[0].plan.name).toBe("Harbor");
});

test("changing one transit speed sets station keeping and all segments only for that mission", () => {
    const state = makeMutableState();
    handleAddMission(state, { type: JaiaActions.ADD_MISSION, newSet: true });
    handleAddMission(state);
    const source = new Mission();
    source.addWaypoint({ lat: 41, lon: -71 });
    source.setTransitSpeed(1);
    const mission = missionSet.getMission(1);
    mission.addWaypoint({ lat: 42, lon: -71 });
    mission.appendWaypointsFrom(source);
    expect(mission.hasMixedTransitSpeeds()).toBe(true);
    handleChangeMissionSpeeds(state, {
        type: JaiaActions.CHANGE_MISSION_SPEEDS,
        missionID: 1,
        missionSpeeds: { transit: 3 },
    });
    const plan = mission.packageMissionForHub("Harbor");
    expect(plan.speeds).toEqual({ transit: 3, stationkeep_outer: 3 });
    expect(plan.segments.map((segment) => segment.speed)).toEqual([3, 3]);
    expect(mission.hasMixedTransitSpeeds()).toBe(false);
    expect(missionSet.getMission(2).getTransitSpeed()).toBe(2);
    expect(missionSet.getMission(2).getStationkeepSpeed()).toBe(2);
});

test("toggling routes does not switch the command set or leave a hidden mission in edit mode", () => {
    const state = makeMutableState();
    const create = { type: JaiaActions.ADD_MISSION, newSet: true };
    handleAddMission(state, create);
    state.missionsManager.assign(1, 1);
    state.missionsManager.toggleAssignment(3, 1);
    handleAddMission(state, create);
    state.missionsManager.assign(2, 1);
    const toggle = { type: JaiaActions.TOGGLE_SET_VISIBILITY };
    handleToggleSetVisibility(state, { ...toggle, inactiveSet: state.inactiveMissionSets[0] });
    expect(state.inactiveMissionSets[0].hidden).toBe(true);
    handleToggleSetVisibility(state, toggle);
    expect(state.missionSetHidden).toBe(true);
    expect(missionSet.getMissionIDInEditMode()).toBe(-1);
    expect(state.missionsManager.getBotIDs(1)).toEqual([2]);
    handleActivateMissionSet(state, {
        type: JaiaActions.ACTIVATE_MISSION_SET,
        inactiveSet: state.inactiveMissionSets[0],
    });
    expect(state.activeSetIndex).toBe(1);
    expect(state.missionSetHidden).toBe(false);
    expect(state.missionsManager.getBotIDs(1)).toEqual([1, 3]);
});
