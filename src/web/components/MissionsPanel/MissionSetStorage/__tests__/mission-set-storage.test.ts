import { handleLoadMissionSet } from "../../../../context/handlers/mission-handlers";
import { makeMutableState } from "../../../../context/handlers/__tests__/handler-test-utils";
import { JaiaActions } from "../../../../context/jaia-actions";
import Mission from "../../../../data/mission_set/mission";
import { missionSet, MISSION_SET_VERSION } from "../../../../data/mission_set/mission-set";
import { missionA, missionB, missionC } from "../../../../data/tests/__mocks__/mission-mock";
import {
    locationA,
    locationB,
    locationC,
    locationD,
} from "../../../../data/tests/__mocks__/waypoint-mock";
import Task from "../../../../data/tasks/task";
import { MissionTask_TaskType } from "@proto/jaiabot/messages/mission";
import { TaskParameterKeys } from "../../../../types/jaia-system-types";
import {
    saveToHub,
    deleteFromHub,
    listSavedMissionSetsFromHub,
    loadSnapshotFromHub,
    LoadResultType,
    loadSnapshotFromFile,
    migrateMission_2_1,
} from "../mission-set-storage";
import { MAX_MISSION_SET_NAME_BYTES, UNASSIGNED_ID } from "../../../../utils/constants";

jest.mock("../../../../utils/jaia-rest-api", () => ({
    ...jest.requireActual("../../../../utils/jaia-rest-api"),
    jaia_rest_api: { request: jest.fn() },
}));

import { jaia_rest_api, JaiaRESTAPIError } from "../../../../utils/jaia-rest-api";
import { APIErrorCode, APIRequest } from "@proto/jaiabot/messages/rest_api";

const mockRequest = jaia_rest_api.request as jest.Mock;

describe("Exercise functions to save and load missions from the hub", () => {
    // In memory fake hub storage to test against
    let fakeHubStorage: Record<string, any> = {};

    beforeEach(() => {
        missionSet.deleteAllMissions();
        fakeHubStorage = {};
        jest.clearAllMocks();
        mockRequest.mockImplementation(async ({ record_query: query }: APIRequest) => {
            const missingName = [query?.get_name, query?.delete_name].find(
                (name) => name !== undefined && !(name in fakeHubStorage),
            );
            if (missingName !== undefined) {
                throw new JaiaRESTAPIError(APIErrorCode.API_ERROR__RECORD_NOT_FOUND, missingName);
            }
            if (query?.save_name !== undefined) {
                fakeHubStorage[query.save_name] = JSON.parse(query.save_content ?? "null");
            }
            if (query?.delete_name !== undefined) {
                delete fakeHubStorage[query.delete_name];
            }
            return {
                record_query_response: {
                    names: query?.list
                        ? Object.keys(fakeHubStorage).sort((a, b) => a.localeCompare(b))
                        : [],
                    content:
                        query?.get_name !== undefined
                            ? JSON.stringify(fakeHubStorage[query.get_name])
                            : undefined,
                },
            };
        });
    });

    test("loading a saved set keeps each mission's speed in its bot plan", async () => {
        for (const speed of [1, 3]) {
            const mission = new Mission();
            missionSet.addMission(mission);
            mission.addWaypoint(locationA);
            mission.setTransitSpeed(speed);
            mission.setStationkeepSpeed(speed);
        }
        await saveToHub("Harbor");
        const { snapshot } = await loadSnapshotFromHub("Harbor");
        handleLoadMissionSet(makeMutableState(), {
            type: JaiaActions.LOAD_MISSION_SET,
            missionSetSnapshot: snapshot!,
        });
        const plans = Array.from(missionSet.getMissions().values(), (mission) =>
            mission.packageMissionForHub("Harbor"),
        );
        expect(plans.map((plan) => plan.speeds)).toEqual([
            { transit: 1, stationkeep_outer: 1 },
            { transit: 3, stationkeep_outer: 3 },
        ]);
    });

    test("Save and retrieve a mission set from the hub", async () => {
        // Create test mission set
        let mission1 = new Mission();
        mission1.addWaypoint(locationA);
        let task1 = new Task();
        task1.setType(MissionTask_TaskType.DIVE);
        task1.setParameter({ key: TaskParameterKeys.MAX_DEPTH, value: 13 });
        mission1.setWaypointTask(1, task1);
        mission1.addWaypoint(locationB);

        let mission2 = new Mission();
        mission2.addWaypoint(locationC);
        let task2 = new Task();
        task2.setType(MissionTask_TaskType.STATION_KEEP);
        mission2.setWaypointTask(1, task2);
        mission2.addWaypoint(locationD);

        const mission1ID = missionSet.addMission(mission1);
        expect(mission1ID).toEqual(1);
        expect(missionSet.getMissions().size).toEqual(1);

        const mission2ID = missionSet.addMission(mission2);
        expect(mission2ID).toEqual(2);
        expect(missionSet.getMissions().size).toEqual(2);

        // Save the mission set to the hub
        await saveToHub("Test-Mission-Set");

        // Retrieve the serialized mission set from the hub
        const loadResult = await loadSnapshotFromHub("Test-Mission-Set");
        expect(loadResult.resultType).toBe(LoadResultType.CURRENT_FORMAT);

        // Update the mission set data
        missionSet.restoreFromSnapshot(loadResult.snapshot!);

        // Verfiy we got what we expected
        expect(missionSet.getMissions().size).toEqual(2);
        expect(missionSet.getNextMissionID()).toEqual(3);
        expect(missionSet.getName()).toEqual("Test-Mission-Set");

        // Verify the 1st mission
        let retrievedMission1 = missionSet.getMission(1);
        expect(retrievedMission1.getMissionID()).toEqual(1);
        expect(retrievedMission1.getWaypoint(1).getLocation().lat).toEqual(locationA.lat);
        expect(retrievedMission1.getWaypoint(1).getLocation().lon).toEqual(locationA.lon);
        expect(retrievedMission1.getWaypoint(1).getTask().getType()).toEqual(
            MissionTask_TaskType.DIVE,
        );
        expect(retrievedMission1.getWaypoint(1).getTask().getDiveParameters().max_depth).toEqual(
            13,
        );
        expect(retrievedMission1.getWaypoint(2).getLocation().lat).toEqual(locationB.lat);
        expect(retrievedMission1.getWaypoint(2).getLocation().lon).toEqual(locationB.lon);
        expect(retrievedMission1.getWaypoint(3)).toBeUndefined();

        let retrievedMission2 = missionSet.getMission(2);
        expect(retrievedMission2.getMissionID()).toEqual(2);
        expect(retrievedMission2.getWaypoint(1).getLocation().lat).toEqual(locationC.lat);
        expect(retrievedMission2.getWaypoint(1).getLocation().lon).toEqual(locationC.lon);
        expect(retrievedMission2.getWaypoint(1).getTask().getType()).toEqual(
            MissionTask_TaskType.STATION_KEEP,
        );
        expect(retrievedMission2.getWaypoint(2).getLocation().lat).toEqual(locationD.lat);
        expect(retrievedMission2.getWaypoint(2).getLocation().lon).toEqual(locationD.lon);
    });

    test("Save multiple missions sets, list them, and delete them", async () => {
        // Verify there are no saved missions sets
        expect((await listSavedMissionSetsFromHub()).length).toEqual(0);

        // Create a mission set and save it to the hub
        missionSet.addMission(missionA);
        missionSet.addMission(missionB);
        expect(missionSet.getMissions().size).toEqual(2);
        await saveToHub("Test-Mission-Set-A");

        let names = await listSavedMissionSetsFromHub();
        // Verify we got what we expected
        expect(names.length).toEqual(1);
        expect(names[0]).toEqual("Test-Mission-Set-A");

        // Create another mission set and save it
        missionSet.deleteAllMissions();
        missionSet.addMission(missionC);
        expect(missionSet.getMissions().size).toEqual(1);
        await saveToHub("Test-Mission-Set-B");

        names = await listSavedMissionSetsFromHub();
        // Verify we got what we expected
        expect(names.length).toEqual(2);
        expect(names[0]).toEqual("Test-Mission-Set-A");
        expect(names[1]).toEqual("Test-Mission-Set-B");

        // Retrieve the first mission set from the hub
        const loadResultA = await loadSnapshotFromHub("Test-Mission-Set-A");

        // Update the mission set data
        missionSet.restoreFromSnapshot(loadResultA.snapshot!);

        expect(missionSet.getMissions().size).toEqual(2);

        // Delete the first set from the hub
        await deleteFromHub("Test-Mission-Set-A");
        names = await listSavedMissionSetsFromHub();
        expect(names.length).toEqual(1);
        expect(names[0]).toEqual("Test-Mission-Set-B");

        // Save another mission set and verify saved list is sorted
        missionSet.deleteAllMissions();
        missionSet.addMission(missionC);
        expect(missionSet.getMissions().size).toEqual(1);
        await saveToHub("Test-Mission-Set-A");

        names = await listSavedMissionSetsFromHub();
        // Verify we got what we expected
        expect(names.length).toEqual(2);
        expect(names[0]).toEqual("Test-Mission-Set-A");
        expect(names[1]).toEqual("Test-Mission-Set-B");

        // Try to delete a mission set that is not saved
        await deleteFromHub("Test-Mission-Set-C");
        names = await listSavedMissionSetsFromHub();
        expect(names.length).toEqual(2);

        // Try to retrieve a mission set that is not saved
        const missingResult = await loadSnapshotFromHub("Test-Mission-Set");
        expect(missingResult.snapshot).toBeNull();
    });

    test("saveToHub stores the set under the given name without renaming it", async () => {
        missionSet.addMission(missionA);
        missionSet.setName("old-name");

        await saveToHub("new-name");

        expect(fakeHubStorage["new-name"].name).toBe("new-name");
        expect(missionSet.getName()).toBe("old-name");
    });

    test("saveToHub leaves the name as it was when the save fails", async () => {
        missionSet.addMission(missionA);
        missionSet.setName("old-name");
        mockRequest.mockRejectedValue(new Error("hub unreachable"));

        await expect(saveToHub("new-name")).rejects.toThrow("hub unreachable");

        expect(missionSet.getName()).toBe("old-name");
    });

    test("Migrate 2.0 hub: bottomDepthSafetyParams moves into segments[0]", async () => {
        const srp = { max_safety_depth: 10, safety_depth_heading: 180 };
        const v20MissionSets = {
            "Old-Set": {
                name: "Old-Set",
                nextMissionID: 2,
                missionIDInEditMode: UNASSIGNED_ID,
                missionSpeeds: { transit: 2, stationkeep_outer: 2 },
                missions: [
                    [
                        1,
                        {
                            waypoints: [{ location: locationA }],
                            bottomDepthSafetyParams: srp,
                        },
                    ],
                ],
                // no version field — treated as 2.0
            },
        };
        fakeHubStorage["Old-Set"] = v20MissionSets["Old-Set"];

        const loadResult = await loadSnapshotFromHub("Old-Set");
        expect(loadResult.resultType).toBe(LoadResultType.OLD_FORMAT);

        expect(loadResult.snapshot!.missions.length).toBe(1);
        const [, mission] = loadResult.snapshot!.missions[0];
        expect(mission.getBottomDepthSafetyParams()).toEqual(srp);
        expect(mission.getSegments()[0].bottom_depth_safety_params).toEqual(srp);
    });

    test("Migrate 2.0 hub: snapshot-level missionSpeeds stamped onto missions without speeds", async () => {
        const speeds = { transit: 3, stationkeep_outer: 2 };
        const v20MissionSets = {
            "Old-Set": {
                name: "Old-Set",
                nextMissionID: 2,
                missionIDInEditMode: UNASSIGNED_ID,
                missionSpeeds: speeds,
                missions: [
                    [1, { waypoints: [{ location: locationA }] }],
                    [
                        2,
                        {
                            waypoints: [{ location: locationB }],
                            speeds: { transit: 1, stationkeep_outer: 1 },
                        },
                    ],
                ],
                // no version field — treated as 2.0
            },
        };
        fakeHubStorage["Old-Set"] = v20MissionSets["Old-Set"];

        const loadResult = await loadSnapshotFromHub("Old-Set");
        expect(loadResult.resultType).toBe(LoadResultType.OLD_FORMAT);

        const [, mission1] = loadResult.snapshot!.missions[0];
        expect(mission1.getTransitSpeed()).toBe(speeds.transit);
        expect(mission1.getStationkeepSpeed()).toBe(speeds.stationkeep_outer);

        // Mission that already has speeds should keep its own
        const [, mission2] = loadResult.snapshot!.missions[1];
        expect(mission2.getTransitSpeed()).toBe(1);
        expect(mission2.getStationkeepSpeed()).toBe(1);
    });

    test("loadSnapshotFromFile returns OLD_FORMAT for version 2.0 file", async () => {
        const fileContent = JSON.stringify({
            version: "2.0",
            snapshot: {
                name: "File-Set",
                nextMissionID: 2,
                missionIDInEditMode: UNASSIGNED_ID,
                missionSpeeds: { transit: 2, stationkeep_outer: 2 },
                missions: [[1, { waypoints: [{ location: locationC }] }]],
            },
        });
        const file = new File([fileContent], "file-set.json", { type: "application/json" });
        // jsdom may not implement File.prototype.text — mock it directly on the instance
        (file as any).text = () => Promise.resolve(fileContent);

        // Simulate file input selection
        const mockInput = document.createElement("input");
        jest.spyOn(document, "createElement").mockReturnValueOnce(mockInput);

        const resultPromise = loadSnapshotFromFile();
        // Trigger the onchange handler with the mock file
        Object.defineProperty(mockInput, "files", { value: [file] });
        mockInput.dispatchEvent(new Event("change"));

        const result = await resultPromise;
        expect(result.resultType).toBe(LoadResultType.OLD_FORMAT);
        expect(result.snapshot).not.toBeNull();
        expect(result.snapshot!.missions.length).toBe(1);
    });

    test("A name longer than hubs can share is cut on load from the hub", async () => {
        const longName = "n".repeat(MAX_MISSION_SET_NAME_BYTES + 10);
        fakeHubStorage[longName] = {
            version: MISSION_SET_VERSION,
            name: longName,
            nextMissionID: 1,
            missionIDInEditMode: UNASSIGNED_ID,
            missions: [],
        };

        const loadResult = await loadSnapshotFromHub(longName);
        expect(loadResult.snapshot!.name).toBe("n".repeat(MAX_MISSION_SET_NAME_BYTES));
    });

    test("A name longer than hubs can share is cut on import from a file", async () => {
        const longName = "f".repeat(MAX_MISSION_SET_NAME_BYTES + 10);
        const fileContent = JSON.stringify({
            version: MISSION_SET_VERSION,
            snapshot: {
                name: longName,
                nextMissionID: 1,
                missionIDInEditMode: UNASSIGNED_ID,
                missions: [],
            },
        });
        const file = new File([fileContent], "long-name.json", { type: "application/json" });
        (file as any).text = () => Promise.resolve(fileContent);

        const mockInput = document.createElement("input");
        jest.spyOn(document, "createElement").mockReturnValueOnce(mockInput);

        const resultPromise = loadSnapshotFromFile();
        Object.defineProperty(mockInput, "files", { value: [file] });
        mockInput.dispatchEvent(new Event("change"));

        const result = await resultPromise;
        expect(result.snapshot!.name).toBe("f".repeat(MAX_MISSION_SET_NAME_BYTES));
    });

    test("loadSnapshotFromFile returns CURRENT_FORMAT for current version file", async () => {
        const fileContent = JSON.stringify({
            version: MISSION_SET_VERSION,
            snapshot: {
                name: "Current-Set",
                nextMissionID: 2,
                missionIDInEditMode: UNASSIGNED_ID,
                missionSpeeds: { transit: 2, stationkeep_outer: 2 },
                missions: [
                    [
                        1,
                        {
                            waypoints: [{ location: locationD }],
                            firstSegment: { speed: 2 },
                        },
                    ],
                ],
            },
        });
        const file = new File([fileContent], "current-set.json", { type: "application/json" });
        (file as any).text = () => Promise.resolve(fileContent);

        const mockInput = document.createElement("input");
        jest.spyOn(document, "createElement").mockReturnValueOnce(mockInput);

        const resultPromise = loadSnapshotFromFile();
        Object.defineProperty(mockInput, "files", { value: [file] });
        mockInput.dispatchEvent(new Event("change"));

        const result = await resultPromise;
        expect(result.resultType).toBe(LoadResultType.CURRENT_FORMAT);
        expect(result.snapshot).not.toBeNull();
        expect(result.snapshot!.missions.length).toBe(1);
    });

    const loadFromFile = (fileContent: string) => {
        const file = new File([fileContent], "set.json", { type: "application/json" });
        (file as any).text = () => Promise.resolve(fileContent);
        const mockInput = document.createElement("input");
        jest.spyOn(document, "createElement").mockReturnValueOnce(mockInput);
        const resultPromise = loadSnapshotFromFile();
        Object.defineProperty(mockInput, "files", { value: [file] });
        mockInput.dispatchEvent(new Event("change"));
        return resultPromise;
    };

    test("loadSnapshotFromFile keeps a legacy dive goal's settings", async () => {
        const legacyFile = {
            id: "1",
            name: "Legacy",
            runIdIncrement: 2,
            botsAssignedToRuns: {},
            runIdInEditMode: "",
            runs: {
                run1: {
                    id: "1",
                    name: "Run 1",
                    assigned: -1,
                    showTableOfWaypoints: false,
                    command: {
                        plan: {
                            goal: [
                                {
                                    location: locationA,
                                    task: {
                                        type: MissionTask_TaskType.DIVE,
                                        dive: {
                                            max_depth: 7,
                                            depth_interval: 2,
                                            hold_time: 5,
                                            bottom_dive: false,
                                        },
                                    },
                                },
                                { location: locationB, task: { type: MissionTask_TaskType.DIVE } },
                            ],
                        },
                    },
                },
            },
        };

        const result = await loadFromFile(JSON.stringify(legacyFile));
        expect(result.resultType).toBe(LoadResultType.OLD_FORMAT);
        const [, mission] = result.snapshot!.missions[0];
        const [diveWithSettings, diveWithoutSettings] = mission.getWaypoints();
        expect(diveWithSettings.getTask().getDiveParameters()).toMatchObject({
            max_depth: 7,
            depth_interval: 2,
            hold_time: 5,
        });
        expect(diveWithoutSettings.getTask().getType()).toBe(MissionTask_TaskType.DIVE);
    });

    test("missing and fractional mission speeds use set defaults and whole numbers", async () => {
        fakeHubStorage["Bay"] = {
            version: MISSION_SET_VERSION,
            speeds: { transit: 3, stationkeep_outer: 1 },
            missions: [
                [1, { waypoints: [] }],
                [2, { firstSegment: { speed: 1.5 }, waypoints: [] }],
            ],
        };
        const { snapshot } = await loadSnapshotFromHub("Bay");
        const [[, first], [, second]] = snapshot!.missions;
        expect(first.getTransitSpeed()).toBe(3);
        expect(first.getStationkeepSpeed()).toBe(1);
        expect(second.getTransitSpeed()).toBe(2);
    });

    test("Migrate 2.0 hub: missionSpeeds become the set's speeds, as whole numbers", async () => {
        fakeHubStorage["Old-Set"] = {
            name: "Old-Set",
            nextMissionID: 2,
            missionIDInEditMode: UNASSIGNED_ID,
            missionSpeeds: { transit: 3, stationkeep_outer: 1.5 },
            missions: [[1, { waypoints: [{ location: locationA }] }]],
        };

        const loadResult = await loadSnapshotFromHub("Old-Set");
        expect(loadResult.snapshot!.speeds).toEqual({ transit: 3, stationkeep_outer: 2 });
    });

    test("loadSnapshotFromFile reports a file holding null as invalid", async () => {
        const result = await loadFromFile("null");
        expect(result.resultType).toBe(LoadResultType.INVALID_FORMAT);
        expect(result.snapshot).toBeNull();
    });

    test("Migrate 2.1: indexed segments become first-segment settings and markers", async () => {
        const srp = { safety_depth: "5" };
        fakeHubStorage["Set-2.1"] = {
            version: "2.1",
            name: "Set-2.1",
            nextMissionID: 2,
            missionIDInEditMode: UNASSIGNED_ID,
            missions: [
                [
                    1,
                    {
                        waypoints: [
                            { location: locationA },
                            { location: locationB, isBypass: true },
                            { location: locationC },
                            { location: locationD },
                        ],
                        segments: [
                            { start_goal_index: 0, speed: 1, bottom_depth_safety_params: srp },
                            { start_goal_index: 2, lane_start_goal_indices: [3], speed: 2 },
                        ],
                    },
                ],
            ],
        };

        const loadResult = await loadSnapshotFromHub("Set-2.1");

        expect(loadResult.resultType).toBe(LoadResultType.OLD_FORMAT);
        const [, mission] = loadResult.snapshot!.missions[0];
        expect(mission.getWaypoint(2)!.getIsDetour()).toBe(true);
        // The detour before the second segment's start belongs to that segment
        expect(mission.getSegments()).toEqual([
            { start_goal_index: 0, speed: 1, bottom_depth_safety_params: srp },
            { start_goal_index: 1, lane_start_goal_indices: [3], speed: 2 },
        ]);
        expect((mission as any).segments).toBeUndefined();
    });

    test("Migrate 2.1: a segment or lane start saved on a detour moves to the next waypoint", () => {
        const migrated = migrateMission_2_1({
            waypoints: [
                { location: locationA },
                { location: locationB, isBypass: true },
                { location: locationC },
                { location: locationD },
            ],
            segments: [
                { start_goal_index: 0, speed: 1 },
                { start_goal_index: 1, lane_start_goal_indices: [1], speed: 2 },
            ],
        });

        expect(migrated.waypoints[1]).toEqual({ location: locationB, isDetour: true });
        expect(migrated.waypoints[2]).toEqual({
            location: locationC,
            segmentStart: { speed: 2 },
            isLaneStart: true,
        });
    });

    test("refuses a mission set from the hub with a version it does not know", async () => {
        fakeHubStorage["Newer-Set"] = { version: "9.9", name: "Newer-Set", missions: [] };

        const loadResult = await loadSnapshotFromHub("Newer-Set");

        expect(loadResult).toEqual({ snapshot: null, resultType: LoadResultType.UNKNOWN_FORMAT });
    });

    test("refuses a mission set file with a version it does not know", async () => {
        const result = await loadFromFile(
            JSON.stringify({ version: "9.9", snapshot: { name: "Newer", missions: [] } }),
        );

        expect(result.resultType).toBe(LoadResultType.UNKNOWN_FORMAT);
        expect(result.snapshot).toBeNull();
    });
});
