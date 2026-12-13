import { handleAddWaypoint, handleDeleteWaypoint, handleMoveWaypoint } from "../waypoint-handlers";
import { missionSet } from "../../../data/mission_set/mission-set";
import { exclusionZoneSet } from "../../../data/exclusion_zones/exclusion-zone-set";
import { jaiaGlobal } from "../../../data/jaia_global/jaia-global";
import Mission from "../../../data/mission_set/mission";
import { JaiaActions } from "../../jaia-actions";
import { MissionTask_TaskType } from "@proto/jaiabot/messages/mission";
import { WaypointSections } from "../../../types/context-types";
import { MAX_WAYPOINTS, UNASSIGNED_ID } from "../../../utils/constants";
import { makeMutableState, resetHandlerSingletons, coord, squareZone } from "./handler-test-utils";

const ZONE_CENTER = coord(41.0, -72.0);
const CLEAR = coord(41.01, -72.01);

/** Adds a mission in edit mode with the given waypoints and selects its first waypoint. */
function addEditedMission(locations = [CLEAR]): Mission {
    const mission = new Mission();
    locations.forEach((location) => mission.addWaypoint(location));
    const missionID = missionSet.addMission(mission);
    jaiaGlobal.setSelectedWaypoint({ waypointNum: 1, missionID, isMoveable: true });
    return mission;
}

describe("placement in the handlers", () => {
    beforeEach(() => {
        resetHandlerSingletons();
        exclusionZoneSet.addZone(squareZone(ZONE_CENTER.lat, ZONE_CENTER.lon));
    });

    test("removing the first segment of a combined route updates station keeping", () => {
        const mission = addEditedMission();
        const second = new Mission();
        second.addWaypoint(coord(41.02, -72.02));
        second.setTransitSpeed(3);
        mission.appendWaypointsFrom(second);
        handleDeleteWaypoint(makeMutableState(), {
            type: JaiaActions.DELETE_WAYPOINT,
            returnToMissions: true,
        });
        expect(mission.packageMissionForHub("Harbor").speeds).toEqual({
            transit: 3,
            stationkeep_outer: 3,
        });
    });

    test("a waypoint added clear of every zone is appended", () => {
        const mission = addEditedMission();

        handleAddWaypoint(makeMutableState(), {
            type: JaiaActions.ADD_WAYPOINT,
            location: coord(41.02, -72.02),
        });

        expect(mission.getWaypoints().length).toBe(2);
    });

    test("a waypoint added inside a zone is appended, since the operator confirmed it", () => {
        const mission = addEditedMission();

        handleAddWaypoint(makeMutableState(), {
            type: JaiaActions.ADD_WAYPOINT,
            location: ZONE_CENTER,
        });

        expect(mission.getWaypoints().length).toBe(2);
    });

    test("adding a waypoint past the limit leaves the mission unchanged", () => {
        const mission = addEditedMission(Array.from({ length: MAX_WAYPOINTS }, () => CLEAR));

        handleAddWaypoint(makeMutableState(), { type: JaiaActions.ADD_WAYPOINT, location: CLEAR });

        expect(mission.getWaypoints().length).toBe(MAX_WAYPOINTS);
    });

    test("a waypoint moved into a zone is moved, since the operator confirmed it", () => {
        const mission = addEditedMission();

        handleMoveWaypoint(makeMutableState(), {
            type: JaiaActions.MOVE_WAYPOINT,
            location: ZONE_CENTER,
        });

        expect(mission.getWaypoint(1)!.getLocation()).toEqual(ZONE_CENTER);
    });
});

describe("workspace waypoint edits", () => {
    beforeEach(resetHandlerSingletons);

    test.each(["before", "after"] as const)(
        "inserting %s keeps the original task and selects the new stop",
        (side) => {
            const mission = addEditedMission();
            const first = mission.getWaypoint(1);
            first.getTask().setType(MissionTask_TaskType.DIVE);
            const target = coord(41.02, -72.03);
            const state = handleAddWaypoint(makeMutableState(), {
                type: JaiaActions.ADD_WAYPOINT,
                location: target,
                insertSide: side,
            });
            const index = side === "before" ? 1 : 2;
            expect(mission.getWaypoint(index).getLocation()).toEqual(target);
            expect(mission.getWaypoint(index).getTask().getType()).toBe(MissionTask_TaskType.NONE);
            expect(mission.getWaypoint(3 - index)).toBe(first);
            expect(jaiaGlobal.getSelectedWaypoint()).toEqual({
                missionID: mission.getMissionID(),
                waypointNum: index,
                isMoveable: false,
            });
            expect(state.visibleWaypointSection).toBe(WaypointSections.TASK);

            const loaded = Mission.fromJSON(JSON.parse(JSON.stringify(mission)));
            expect(
                loaded
                    .getWaypoint(3 - index)
                    .getTask()
                    .getType(),
            ).toBe(MissionTask_TaskType.DIVE);
            expect(loaded.getWaypoint(index).getLocation()).toEqual(target);
        },
    );

    test("insertion uses the visible number without dropping suppressed waypoints or detours", () => {
        const end = coord(41.06, -72.06);
        const detour = coord(41.03, -72.03);
        const added = coord(41.05, -72.05);
        const mission = addEditedMission([CLEAR, ZONE_CENTER, end]);
        mission.reroute([
            { suppress: false, detoursAfter: [detour] },
            { suppress: true, detoursAfter: [] },
            { suppress: false, detoursAfter: [] },
        ]);
        mission.insertWaypoint(2, "after", added);
        expect(mission.getWaypoints()).toHaveLength(3);
        mission.insertWaypoint(3, "before", added);
        expect(mission.getWaypoints().map((w) => w.getLocation())).toEqual([
            CLEAR,
            detour,
            added,
            end,
        ]);
        mission.restoreOriginalWaypoints();
        expect(mission.getWaypoints().map((w) => w.getLocation())).toEqual([
            CLEAR,
            ZONE_CENTER,
            added,
            end,
        ]);
    });

    test("insertion at the waypoint limit leaves the selected stop in place", () => {
        const mission = addEditedMission(Array.from({ length: MAX_WAYPOINTS }, () => CLEAR));
        const original = jaiaGlobal.getSelectedWaypoint();
        handleAddWaypoint(makeMutableState(), {
            type: JaiaActions.ADD_WAYPOINT,
            location: ZONE_CENTER,
            insertSide: "after",
        });
        expect(mission.getWaypoints()).toHaveLength(MAX_WAYPOINTS);
        expect(jaiaGlobal.getSelectedWaypoint()).toBe(original);
    });

    test("a drag moves only its own waypoint and stops working when edit mode ends", () => {
        const mission = addEditedMission([CLEAR, CLEAR]);
        const clickedWaypoint = {
            missionID: mission.getMissionID(),
            waypointNum: 2,
            isMoveable: false,
        };
        const state = makeMutableState();
        const action = {
            type: JaiaActions.MOVE_WAYPOINT,
            clickedWaypoint,
            location: coord(41.02, -72.03),
        };
        handleMoveWaypoint(state, action);
        expect(mission.getWaypoint(2).getLocation()).toEqual(action.location);
        expect(mission.getWaypoint(1).getLocation()).toEqual(CLEAR);
        expect(jaiaGlobal.getSelectedWaypoint().waypointNum).toBe(1);
        missionSet.setMissionIDInEditMode(UNASSIGNED_ID);
        handleMoveWaypoint(state, { ...action, location: CLEAR });
        expect(mission.getWaypoint(2).getLocation()).toEqual(action.location);
    });
});
