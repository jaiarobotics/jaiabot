import * as fs from "fs";
import * as path from "path";
import * as turf from "@turf/turf";
import cloneDeep from "lodash/cloneDeep";

import Task from "../../tasks/task";
import { gridPlan, GridPlanningStates } from "../grid-plan";
import { gridLayer } from "../../../openlayers/layers/vector/grid-layer";
import { missionSet } from "../../mission_set/mission-set";
import { jaiaGlobal } from "../../jaia_global/jaia-global";
import { handleChangeGridPlanningState } from "../../../context/handlers/survey-handlers";
import {
    makeMutableState,
    resetHandlerSingletons,
} from "../../../context/handlers/__tests__/handler-test-utils";
import { JaiaActions } from "../../../context/jaia-actions";
import { TaskParameterKeys } from "../../../types/jaia-system-types";
import { DEFAULT_MISSION_SET_NAME, DEFAULT_SPEED } from "../../../utils/constants";
import { GeographicCoordinate } from "@proto/jaiabot/messages/geographic_coordinate";
import {
    BottomDepthSafetyParams,
    MissionPlan,
    MissionTask,
    MissionTask_TaskType,
    Speeds,
} from "@proto/jaiabot/messages/mission";
import { SurveyPlanRequest } from "@proto/jaiabot/messages/rest_api";

// The REST API's survey planner is a Python port of the JCC's. These fixtures record what the
// JCC plans for each case, and the Python tests check the port against them. Regenerate after
// a change to the JCC survey planner with:
//   REGENERATE_SURVEY_FIXTURES=1 npm test -- survey-plan-fixtures
const FIXTURE_DIR = path.resolve(__dirname, "fixtures");
const REGENERATE = process.env.REGENERATE_SURVEY_FIXTURES === "1";
const REGENERATE_HELP =
    "The JCC survey planner's output no longer matches the committed fixture. If the change is " +
    "intended, regenerate the fixtures from src/web with " +
    "REGENERATE_SURVEY_FIXTURES=1 npm test -- survey-plan-fixtures, check the fixture diff, and " +
    "port the change to src/python/pyjaia/src/pyjaia/survey_planner/ until its tests pass.";

interface SurveyCase {
    name: string;
    description: string;
    numBots: number;
    request: SurveyPlanRequest;
    /** Each lane has exactly the per-lane point cap. */
    atPointCap?: boolean;
}

interface SurveyFixture {
    generated_by: string;
    description: string;
    num_bots: number;
    request: SurveyPlanRequest;
    /** Each mission plan, in the order the mission plans go to the bots. */
    plans: MissionPlan[];
}

const ORIGIN: GeographicCoordinate = { lat: 41.66, lon: -71.27 };

function offset(from: GeographicCoordinate, bearing: number, meters: number): GeographicCoordinate {
    const [lon, lat] = turf.rhumbDestination([from.lon, from.lat], meters, bearing, {
        units: "meters",
    }).geometry.coordinates;
    return { lat, lon };
}

function centerline(start: GeographicCoordinate, bearing: number, meters: number) {
    return { centerline_start: start, centerline_end: offset(start, bearing, meters) };
}

const DIVE: MissionTask = {
    type: MissionTask_TaskType.DIVE,
    dive: { max_depth: 10, depth_interval: 2, hold_time: 5 },
    surface_drift: { drift_time: 15 },
};

const SPEEDS: Speeds = { transit: DEFAULT_SPEED, stationkeep_outer: DEFAULT_SPEED };

const SAFETY_RETURN: BottomDepthSafetyParams = {
    constant_heading: 215,
    constant_heading_time: 30,
    constant_heading_speed: 2,
    safety_depth: 4,
};

// Lane lengths are kept off multiples of the point spacing, where rounding could add a point
const CASES: SurveyCase[] = [
    {
        name: "one_bot_one_lane",
        description: "1 bot, 1 lane running north; defaults for everything optional",
        numBots: 1,
        request: {
            mission_start: offset(ORIGIN, 180, 50),
            mission_end: offset(ORIGIN, 200, 60),
            lanes: {
                ...centerline(ORIGIN, 0, 110),
                num_lanes: 1,
                lane_spacing: 20,
                point_spacing: 25,
            },
            survey_task: DIVE,
            speeds: SPEEDS,
        },
    },
    {
        name: "lanes_equal_bots",
        description:
            "3 lanes on 3 bots running east; start, survey and end tasks differ; speeds, repeats and name set",
        numBots: 3,
        request: {
            mission_start: offset(ORIGIN, 270, 40),
            mission_end: offset(ORIGIN, 250, 50),
            lanes: {
                ...centerline(ORIGIN, 90, 155),
                num_lanes: 3,
                lane_spacing: 20,
                point_spacing: 30,
            },
            survey_task: {
                type: MissionTask_TaskType.SURFACE_DRIFT,
                surface_drift: { drift_time: 20 },
            },
            start_task: {
                type: MissionTask_TaskType.STATION_KEEP,
                station_keep: { station_keep_time: 30 },
            },
            end_task: {
                type: MissionTask_TaskType.CONSTANT_HEADING,
                constant_heading: {
                    constant_heading: 90,
                    constant_heading_time: 10,
                    constant_heading_speed: 2,
                },
            },
            speeds: { transit: 3, stationkeep_outer: 1 },
            repeats: 3,
            mission_name: "east survey",
        },
    },
    {
        name: "more_lanes_than_bots",
        description:
            "7 lanes on 3 bots at an oblique angle, the first bot taking the extra lane; mission start nearest the last lane built, so the lane order is reversed; safety return; hydrophone on",
        numBots: 3,
        request: {
            mission_start: offset(ORIGIN, 125, 120),
            mission_end: offset(ORIGIN, 145, 130),
            lanes: {
                ...centerline(ORIGIN, 35, 205),
                num_lanes: 7,
                lane_spacing: 15,
                point_spacing: 20,
            },
            survey_task: { ...DIVE, start_pam: true },
            safety_return: SAFETY_RETURN,
            speeds: SPEEDS,
        },
    },
    {
        name: "seven_lanes_per_bot",
        description: "14 lanes on 2 bots, the most lanes a bot can take",
        numBots: 2,
        request: {
            mission_start: offset(ORIGIN, 180, 30),
            mission_end: offset(ORIGIN, 190, 40),
            lanes: {
                ...centerline(ORIGIN, 0, 75),
                num_lanes: 14,
                lane_spacing: 10,
                point_spacing: 10,
            },
            survey_task: {
                type: MissionTask_TaskType.STATION_KEEP,
                station_keep: { station_keep_time: 10 },
            },
            speeds: SPEEDS,
        },
    },
    {
        name: "point_cap_reached",
        description:
            "2 lanes on 1 bot, each with exactly the per-lane point cap of 38 points: 78 waypoints",
        numBots: 1,
        atPointCap: true,
        request: {
            mission_start: offset(ORIGIN, 120, 30),
            mission_end: offset(ORIGIN, 130, 40),
            lanes: {
                ...centerline(ORIGIN, 300, 375),
                num_lanes: 2,
                lane_spacing: 25,
                point_spacing: 10,
            },
            survey_task: DIVE,
            speeds: SPEEDS,
        },
    },
    {
        name: "more_bots_than_lanes",
        description:
            "2 lanes on 4 bots running west: one lane per mission and 2 bots idle; no survey task; safety return",
        numBots: 4,
        request: {
            mission_start: offset(ORIGIN, 90, 30),
            mission_end: offset(ORIGIN, 70, 40),
            lanes: {
                ...centerline(ORIGIN, 270, 90),
                num_lanes: 2,
                lane_spacing: 20,
                point_spacing: 20,
            },
            survey_task: { type: MissionTask_TaskType.NONE },
            safety_return: SAFETY_RETURN,
            speeds: SPEEDS,
        },
    },
    {
        name: "short_centerline",
        description:
            "2 lanes on 2 bots, centerline shorter than the point spacing: one point per lane",
        numBots: 2,
        request: {
            mission_start: offset(ORIGIN, 180, 30),
            mission_end: offset(ORIGIN, 200, 40),
            lanes: {
                ...centerline(ORIGIN, 45, 8),
                num_lanes: 2,
                lane_spacing: 15,
                point_spacing: 10,
            },
            survey_task: DIVE,
            speeds: SPEEDS,
        },
    },
];

/** Sets a task the way an operator does in the survey planner: type first, then each value. */
function configureTask(task: Task, missionTask: MissionTask) {
    task.setType(missionTask.type ?? MissionTask_TaskType.NONE);
    const values: [TaskParameterKeys, number | undefined][] = [
        [TaskParameterKeys.MAX_DEPTH, missionTask.dive?.max_depth],
        [TaskParameterKeys.DEPTH_INTERVAL, missionTask.dive?.depth_interval],
        [TaskParameterKeys.HOLD_TIME, missionTask.dive?.hold_time],
        [TaskParameterKeys.DRIFT_TIME, missionTask.surface_drift?.drift_time],
        [TaskParameterKeys.HEADING, missionTask.constant_heading?.constant_heading],
        [
            TaskParameterKeys.CONSTANT_HEADING_TIME,
            missionTask.constant_heading?.constant_heading_time,
        ],
        [TaskParameterKeys.SPEED, missionTask.constant_heading?.constant_heading_speed],
        [TaskParameterKeys.STATION_KEEP_TIME, missionTask.station_keep?.station_keep_time],
    ];
    for (const [key, value] of values) {
        if (value !== undefined) task.setParameter({ key, value });
    }
    task.setUseHydrophone(missionTask.start_pam ?? false);
}

function configureSafetyReturn(safetyReturn: BottomDepthSafetyParams) {
    const task = gridPlan.getSRPTask();
    const values: [TaskParameterKeys, number | undefined][] = [
        [TaskParameterKeys.HEADING, safetyReturn.constant_heading],
        [TaskParameterKeys.CONSTANT_HEADING_TIME, safetyReturn.constant_heading_time],
        [TaskParameterKeys.SPEED, safetyReturn.constant_heading_speed],
        [TaskParameterKeys.SAFETY_DEPTH, safetyReturn.safety_depth],
    ];
    for (const [key, value] of values) {
        if (value !== undefined) task.setParameter({ key, value });
    }
}

/** Number of points the JCC places along a lane of the centerline's length, before any cap. */
function uncappedPointsPerLane(request: SurveyPlanRequest) {
    const lanes = request.lanes!;
    const length = turf.distance(
        [lanes.centerline_start!.lon, lanes.centerline_start!.lat],
        [lanes.centerline_end!.lon, lanes.centerline_end!.lat],
        { units: "meters" },
    );
    return Math.max(1, Math.ceil(length / lanes.point_spacing!));
}

/**
 * Runs the JCC survey planner on a case, stepping through the planning states as the
 * operator does, and packages the resulting missions as they are sent to the bots.
 */
function planSurvey(surveyCase: SurveyCase): MissionPlan[] {
    const { request, numBots } = surveyCase;
    const lanes = request.lanes!;
    const mutableState = makeMutableState();
    const changeState = (gridPlanningState: GridPlanningStates) =>
        handleChangeGridPlanningState(mutableState, {
            type: JaiaActions.SURVEY_CHANGE_PLANNING_STATE,
            gridPlanningState,
        });

    gridPlan.setMissionStart(request.mission_start!);
    gridPlan.setMissionEnd(request.mission_end!);
    changeState(GridPlanningStates.ACCEPTING_GRID_DRAWING);

    gridPlan.setNumOfBots(numBots);
    gridPlan.setNumOfLanes(lanes.num_lanes!);
    gridPlan.clampNumOfLanesToBots();
    gridPlan.calculateMaxPointsPerLane();
    gridPlan.setLaneSpacing(lanes.lane_spacing!);
    gridPlan.setPointSpacing(lanes.point_spacing!);
    gridLayer.setCenterLine(lanes.centerline_start!, lanes.centerline_end!);

    // Every case is one the REST API accepts, which never caps lanes or points
    expect(gridPlan.getNumOfLanes()).toBe(lanes.num_lanes);
    const maxPointsPerLane = gridPlan.getMaxWaypointsPerLane();
    if (surveyCase.atPointCap) expect(uncappedPointsPerLane(request)).toBe(maxPointsPerLane);
    else expect(uncappedPointsPerLane(request)).toBeLessThan(maxPointsPerLane);

    changeState(GridPlanningStates.ACCEPTING_TASK);
    configureTask(gridPlan.getSurveyTask(), request.survey_task!);

    changeState(GridPlanningStates.ACCEPTING_START_TASK);
    if (request.start_task) configureTask(gridPlan.getStartTask(), request.start_task);

    changeState(GridPlanningStates.ACCEPTING_END_TASK);
    if (request.end_task) configureTask(gridPlan.getEndTask(), request.end_task);

    changeState(GridPlanningStates.OFFERING_SRP);
    if (request.safety_return) {
        changeState(GridPlanningStates.ACCEPTING_SRP);
        configureSafetyReturn(request.safety_return);
    }

    missionSet.setMissionSpeeds(request.speeds!);
    changeState(GridPlanningStates.APPROVED);

    return [...missionSet.getMissions().values()]
        .sort((a, b) => a.getMissionID() - b.getMissionID())
        .map((mission) => {
            mission.setRepeats(request.repeats ?? 1);
            return mission.packageMissionForHub(request.mission_name ?? DEFAULT_MISSION_SET_NAME);
        });
}

function fixturePath(name: string) {
    return path.join(FIXTURE_DIR, `${name}.json`);
}

describe("survey planner fixtures for the REST API", () => {
    const savedTaskDefaults = cloneDeep(jaiaGlobal.getDefaultTaskParameters());

    beforeEach(() => {
        resetHandlerSingletons();
        jaiaGlobal.setDefaultTaskParameters(cloneDeep(savedTaskDefaults));
    });

    test.each(CASES)("$name", (surveyCase) => {
        const fixture: SurveyFixture = {
            generated_by: "src/web/data/survey_planner/__tests__/survey-plan-fixtures.test.ts",
            description: surveyCase.description,
            num_bots: surveyCase.numBots,
            request: surveyCase.request,
            plans: planSurvey(surveyCase),
        };
        // Drops undefined fields, as the committed JSON does
        const generated = JSON.parse(JSON.stringify(fixture));

        if (REGENERATE) {
            fs.mkdirSync(FIXTURE_DIR, { recursive: true });
            fs.writeFileSync(
                fixturePath(surveyCase.name),
                JSON.stringify(generated, null, 4) + "\n",
            );
            return;
        }

        if (!fs.existsSync(fixturePath(surveyCase.name))) {
            throw new Error(
                `${fixturePath(surveyCase.name)} is missing; run with REGENERATE_SURVEY_FIXTURES=1`,
            );
        }
        const committed = JSON.parse(fs.readFileSync(fixturePath(surveyCase.name), "utf8"));
        try {
            expect(generated).toEqual(committed);
        } catch (error) {
            // Jest's expect takes no message, so put the instructions above its diff
            (error as Error).message = `${REGENERATE_HELP}\n\n${(error as Error).message}`;
            throw error;
        }
    });

    test("every fixture file has a case", () => {
        const names = fs.readdirSync(FIXTURE_DIR).map((file) => path.basename(file, ".json"));
        expect(names.sort()).toEqual(CASES.map((surveyCase) => surveyCase.name).sort());
    });
});
