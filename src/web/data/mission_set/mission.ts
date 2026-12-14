import { GeographicCoordinate } from "@proto/jaiabot/messages/geographic_coordinate";
import {
    BottomDepthSafetyParams,
    MissionPlan,
    MissionPlan_Goal,
    MissionPlan_MissionStart,
    MissionPlan_MovementType,
    MissionPlan_Segment,
} from "@proto/jaiabot/messages/mission";
import cloneDeep from "lodash/cloneDeep";
import Waypoint, { MissionWaypoint, SegmentParams } from "../waypoints/waypoint";
import Task from "../tasks/task";
import { GhostParameters, TaskParameterKeys } from "../../types/jaia-system-types";
import {
    clampInteger,
    clampSpeed,
    clampTaskParameters,
    TaskParameterFields,
} from "../../utils/input";
import {
    DEFAULT_SPEED,
    MAX_REPEATS,
    MAX_WAYPOINTS,
    MIN_REPEATS,
    UNASSIGNED_ID,
} from "../../utils/constants";

const SAFETY_RETURN_FIELDS: TaskParameterFields<BottomDepthSafetyParams> = {
    constant_heading: TaskParameterKeys.HEADING,
    constant_heading_time: TaskParameterKeys.CONSTANT_HEADING_TIME,
    constant_heading_speed: TaskParameterKeys.SPEED,
    safety_depth: TaskParameterKeys.SAFETY_DEPTH,
};

/** What a reroute does to one original waypoint, in the order of the original waypoints. */
export interface RerouteStep {
    /** The waypoint is blocked, so it is taken out of the path. */
    suppress: boolean;
    /** Detour points on the leg from this waypoint to the next one that is kept. */
    detoursAfter: GeographicCoordinate[];
}

/** Outcome of Mission.reroute. */
export type RerouteResult =
    | {
          kind: "changed";
          /** How many original waypoints are suppressed after the reroute. */
          suppressed: number;
          /** How many original waypoints were suppressed and are now back in the path. */
          restored: number;
          detoursAdded: number;
      }
    | { kind: "overWaypointLimit" };

/** Outcome of Mission.restoreOriginalWaypoints. */
export interface RestoreResult {
    /** How many original waypoints were suppressed and are now back in the path. */
    restored: number;
    detoursRemoved: number;
}

export default class Mission {
    private missionID: number;
    private waypoints: MissionWaypoint[];
    private stationkeepSpeed: number;
    private repeats: number;
    /** Settings of the first segment, which always starts at goal 0. Later segments' are markers on waypoints. */
    private firstSegment: SegmentParams;
    private ghostParameters: GhostParameters;

    constructor() {
        // missionID assigned by missionSet singleton
        // speeds set by missionSet singleton
        this.waypoints = [];
        this.stationkeepSpeed = DEFAULT_SPEED;
        this.repeats = 1;
        this.firstSegment = {};
        this.ghostParameters = { hasStarted: false, botID: UNASSIGNED_ID, repeats: 1 };
    }

    getMissionID() {
        return this.missionID;
    }

    // Set automatically when a Mission is added to the Missions singleton
    setMissionID(missionID: number) {
        this.missionID = missionID;
    }

    /** The waypoints that are shown and sent: every stored waypoint that is not suppressed. */
    getWaypoints(): readonly Waypoint[] {
        return this.visibleWaypoints();
    }

    /** The operator's waypoints, suppressed ones included and detours left out: a reroute's input. */
    getOriginalWaypoints(): readonly Waypoint[] {
        return this.originalWaypoints();
    }

    getSuppressedWaypoints(): readonly Waypoint[] {
        return this.waypoints.filter((waypoint) => waypoint.getIsSuppressed());
    }

    /**
     * Applies a reroute computed from the original waypoints: drops the old detours, sets
     * which original waypoints are suppressed, and inserts the new detours after their
     * waypoint. Markers stay on the original waypoints. Leaves the mission unchanged if the
     * result would exceed MAX_WAYPOINTS.
     *
     * @param {RerouteStep[]} steps One step per original waypoint, in order
     * @returns {RerouteResult} What changed, or why nothing did
     */
    reroute(steps: RerouteStep[]): RerouteResult {
        const originals = this.originalWaypoints();
        if (steps.length !== originals.length) {
            throw new Error(
                `reroute: ${steps.length} steps for ${originals.length} original waypoints`,
            );
        }
        // Detours lead to a kept waypoint; a mission with none kept is reported, not rerouted
        const lastKept = steps.map((step) => !step.suppress).lastIndexOf(true);
        if (
            lastKept < 0 ||
            steps.some((step, i) => i >= lastKept && step.detoursAfter.length > 0)
        ) {
            throw new Error("reroute: no kept waypoint, or detours after the last kept waypoint");
        }

        const needed = steps.reduce(
            (count, step) => count + (step.suppress ? 0 : 1) + step.detoursAfter.length,
            0,
        );
        if (needed > MAX_WAYPOINTS) return { kind: "overWaypointLimit" };

        let suppressed = 0;
        let restored = 0;
        let detoursAdded = 0;
        const rerouted: MissionWaypoint[] = [];
        originals.forEach((waypoint, i) => {
            const step = steps[i];
            if (step.suppress) suppressed++;
            else if (waypoint.getIsSuppressed()) restored++;
            waypoint.setIsSuppressed(step.suppress);
            rerouted.push(waypoint);
            for (const location of step.detoursAfter) {
                const detour = new MissionWaypoint(cloneDeep(location));
                detour.setIsDetour(true);
                rerouted.push(detour);
                detoursAdded++;
            }
        });
        this.waypoints = rerouted;
        return { kind: "changed", suppressed, restored, detoursAdded };
    }

    /**
     * Removes every detour and brings back every suppressed waypoint.
     *
     * @returns {RestoreResult} What the restore changed
     */
    restoreOriginalWaypoints(): RestoreResult {
        const originals = this.originalWaypoints();
        const detoursRemoved = this.waypoints.length - originals.length;
        let restored = 0;
        originals.forEach((waypoint) => {
            if (waypoint.getIsSuppressed()) restored++;
            waypoint.setIsSuppressed(false);
        });
        this.waypoints = originals;
        return { restored, detoursRemoved };
    }

    /**
     * The waypoints counted against the limit: the visible ones, detours included, or the
     * original ones, suppressed included, whichever is more.
     *
     * @returns {number} The waypoint count
     */
    getLimitedWaypointCount(): number {
        // Restore brings suppressed waypoints back, so they count as well as detours
        return Math.max(this.visibleWaypoints().length, this.originalWaypoints().length);
    }

    /** Has detours or suppressed waypoints, so restoring the original waypoints would change it. */
    isRerouted(): boolean {
        return this.waypoints.some(
            (waypoint) => waypoint.getIsDetour() || waypoint.getIsSuppressed(),
        );
    }

    getTransitSpeed(): number {
        return this.firstSegment.speed ?? DEFAULT_SPEED;
    }

    hasMixedTransitSpeeds() {
        return this.waypoints.some((waypoint) => {
            const speed = waypoint.getSegmentStart()?.speed;
            return speed !== undefined && speed !== this.getTransitSpeed();
        });
    }

    /** Sets the transit speed of every segment. */
    setTransitSpeed(speed: number) {
        this.firstSegment.speed = speed;
        for (const waypoint of this.waypoints) {
            const segmentStart = waypoint.getSegmentStart();
            if (segmentStart) segmentStart.speed = speed;
        }
    }

    getStationkeepSpeed(): number {
        return this.stationkeepSpeed;
    }

    setStationkeepSpeed(speed: number) {
        this.stationkeepSpeed = speed;
    }

    getRepeats() {
        return this.repeats;
    }

    setRepeats(repeats: number) {
        this.repeats = clampInteger(repeats, MIN_REPEATS, MAX_REPEATS);
    }

    getBottomDepthSafetyParams() {
        return this.firstSegment.bottom_depth_safety_params;
    }

    setBottomDepthSafetyParams(bottomDepthSafetyParams: BottomDepthSafetyParams) {
        this.firstSegment.bottom_depth_safety_params = bottomDepthSafetyParams;
    }

    /** The segments as they are sent to the bot, computed from the mission's markers. */
    getSegments(): MissionPlan_Segment[] {
        return this.buildPlan().segments;
    }

    /**
     * Marks a waypoint as the start of a survey lane, where the bot resumes after a safety
     * return.
     *
     * @param {number} waypointNum 1-based visible waypoint number
     * @returns {void}
     */
    setLaneStart(waypointNum: number) {
        const index = this.storedIndex(waypointNum);
        if (index !== undefined) this.waypoints[index].setIsLaneStart(true);
    }

    getRunningBotIDs() {
        const { hasStarted, botID, runningBotIDs } = this.ghostParameters;
        return runningBotIDs ?? (hasStarted ? [botID] : []);
    }

    getGhostParameters() {
        return this.ghostParameters;
    }

    setGhostParameters(ghostParameters: GhostParameters) {
        this.ghostParameters = ghostParameters;
    }

    resetGhostParameters() {
        this.ghostParameters = { hasStarted: false, botID: UNASSIGNED_ID, repeats: 1 };
    }

    getWaypoint(waypointNum: number): Waypoint | undefined {
        return this.visibleWaypoints()[waypointNum - 1];
    }

    /**
     * Visible number of a waypoint this mission holds, or undefined if it is suppressed or
     * not in this mission. Waypoint objects persist through an operation, so this finds the
     * same waypoint's number afterwards.
     *
     * @param {Waypoint} waypoint Waypoint previously returned by this mission
     * @returns {number | undefined} 1-based visible waypoint number
     */
    getWaypointNum(waypoint: Waypoint): number | undefined {
        const index = this.visibleWaypoints().indexOf(waypoint as MissionWaypoint);
        return index >= 0 ? index + 1 : undefined;
    }

    insertWaypoint(waypointNum: number, side: "before" | "after", location: GeographicCoordinate) {
        const anchor = this.storedIndex(waypointNum);
        if (
            anchor === undefined ||
            this.waypoints[anchor].getIsDetour() ||
            this.getLimitedWaypointCount() >= MAX_WAYPOINTS
        )
            return;
        this.waypoints.splice(
            anchor + (side === "after" ? 1 : 0),
            0,
            new MissionWaypoint(location),
        );
    }

    addWaypoint(location: GeographicCoordinate) {
        this.waypoints.push(new MissionWaypoint(location));
    }

    /**
     * Appends copies of the given waypoints' locations and tasks. Flags are not copied:
     * only Mission's own operations make detour or suppressed waypoints.
     *
     * @param {readonly Waypoint[]} waypoints Waypoints to copy onto the end of the mission
     * @returns {void}
     */
    addWaypoints(waypoints: readonly Waypoint[]) {
        for (const source of waypoints) {
            const waypoint = new MissionWaypoint(cloneDeep(source.getLocation()));
            waypoint.setTask(cloneDeep(source.getTask()));
            this.waypoints.push(waypoint);
        }
    }

    /**
     * Appends copies of another mission's stored waypoints, flags and markers included, so a
     * combined mission keeps each source's detours, suppressed waypoints and segments. The
     * source's first segment becomes this mission's first segment if this mission is empty,
     * and otherwise a marker on the source's first appended waypoint.
     *
     * @param {Mission} source Mission whose stored waypoints are copied
     * @returns {void}
     */
    appendWaypointsFrom(source: Mission) {
        if (source.waypoints.length === 0) return;
        const appended = cloneDeep(source.waypoints);
        const firstOriginal = appended.find((waypoint) => !waypoint.getIsDetour());
        if (firstOriginal && !firstOriginal.getSegmentStart()) {
            firstOriginal.setSegmentStart(cloneDeep(source.firstSegment));
        }
        this.waypoints.push(...appended);
        this.promoteFirstMarker();
    }

    /**
     * Deletes a waypoint. A segment or lane start it carried moves to the next original
     * waypoint, unless that one already starts a segment, in which case the deleted one is
     * dropped. Markers never go on detours, which reroute and restore discard. Detours before
     * the first kept waypoint or after the last no longer join two kept waypoints, so they are
     * removed too; otherwise the mission would start or end at a detour point.
     *
     * @param {number} waypointNum 1-based visible waypoint number
     * @returns {void}
     */
    deleteWaypoint(waypointNum: number) {
        const index = this.storedIndex(waypointNum);
        if (index === undefined) return;
        const [deleted] = this.waypoints.splice(index, 1);
        const next = this.waypoints.slice(index).find((waypoint) => !waypoint.getIsDetour());
        if (next && !next.getSegmentStart()) {
            if (deleted.getSegmentStart()) {
                next.setSegmentStart(deleted.getSegmentStart());
                next.setIsLaneStart(false);
            } else if (deleted.getIsLaneStart()) {
                next.setIsLaneStart(true);
            }
        }
        const isKept = (waypoint: MissionWaypoint) =>
            !waypoint.getIsDetour() && !waypoint.getIsSuppressed();
        const firstKept = this.waypoints.findIndex(isKept);
        const lastKept = this.waypoints.findLastIndex(isKept);
        this.waypoints = this.waypoints.filter(
            (waypoint, i) => !waypoint.getIsDetour() || (i > firstKept && i < lastKept),
        );
        this.promoteFirstMarker();
    }

    /**
     * Keeps the first segment's settings on Mission: a marker that ends up on the first
     * original waypoint replaces them, since the segment they described has no waypoints left.
     *
     * @returns {void}
     */
    private promoteFirstMarker() {
        const first = this.waypoints.find((waypoint) => !waypoint.getIsDetour());
        if (!first?.getSegmentStart()) return;
        this.firstSegment = first.getSegmentStart()!;
        first.setSegmentStart(undefined);
    }

    /**
     * Replaces a waypoint's task. A detour waypoint never carries a task.
     *
     * @param {number} waypointNum 1-based visible waypoint number
     * @param {Task} task Task to give the waypoint
     * @returns {void}
     */
    setWaypointTask(waypointNum: number, task: Task) {
        const index = this.storedIndex(waypointNum);
        if (index === undefined || this.waypoints[index].getIsDetour()) return;
        this.waypoints[index].setTask(task);
    }

    /**
     * Puts back a waypoint's location and task from a copy saved before editing began,
     * leaving its flags and identity unchanged.
     *
     * @param {number} waypointNum 1-based visible waypoint number
     * @param {Waypoint} saved Copy of the waypoint taken before the edits
     * @returns {void}
     */
    revertWaypoint(waypointNum: number, saved: Waypoint) {
        const index = this.storedIndex(waypointNum);
        if (index === undefined || !saved) return;
        this.waypoints[index].setLocation(cloneDeep(saved.getLocation()));
        this.waypoints[index].setTask(cloneDeep(saved.getTask()));
    }

    private originalWaypoints(): MissionWaypoint[] {
        return this.waypoints.filter((waypoint) => !waypoint.getIsDetour());
    }

    private visibleWaypoints(): MissionWaypoint[] {
        return this.waypoints.filter((waypoint) => !waypoint.getIsSuppressed());
    }

    /** Stored array index of a 1-based visible waypoint number, or undefined if out of range. */
    private storedIndex(waypointNum: number): number | undefined {
        const waypoint = this.visibleWaypoints()[waypointNum - 1];
        return waypoint ? this.waypoints.indexOf(waypoint) : undefined;
    }

    moveWaypoint(waypointNum: number, location: GeographicCoordinate) {
        const index = this.storedIndex(waypointNum);
        if (index !== undefined) this.waypoints[index].setLocation(location);
    }

    packageMissionForHub(missionSetName: string) {
        const plan = this.buildPlan();
        const missionPlan: MissionPlan = {
            start: MissionPlan_MissionStart.START_IMMEDIATELY,
            movement: MissionPlan_MovementType.TRANSIT,
            goal: plan.goals,
            recovery: {
                recover_at_final_goal: true,
            },
            speeds: {
                transit: clampSpeed(this.getTransitSpeed()),
                stationkeep_outer: clampSpeed(this.getStationkeepSpeed()),
            },
            repeats: clampInteger(this.repeats, MIN_REPEATS, MAX_REPEATS),
            mission_name: missionSetName,
            segments: plan.segments.map((segment) => this.packageSegmentForHub(segment)),
        };

        return missionPlan;
    }

    /**
     * Copies a segment with its speed and safety return parameters clamped to their bounds
     * in mission.proto
     *
     * @param {MissionPlan_Segment} segment Segment to package
     * @returns {MissionPlan_Segment} Segment for the Hub/Bot
     */
    private packageSegmentForHub(segment: MissionPlan_Segment) {
        const packaged = { ...segment };
        if (segment.speed !== undefined) {
            packaged.speed = clampSpeed(segment.speed);
        }
        if (segment.bottom_depth_safety_params) {
            packaged.bottom_depth_safety_params = clampTaskParameters(
                segment.bottom_depth_safety_params,
                SAFETY_RETURN_FIELDS,
                true,
            );
        }
        return packaged;
    }

    /**
     * Builds the goals and segments sent to the bot in one pass over the stored waypoints, so
     * segment indices always count the goals sent with them. Suppressed waypoints are skipped;
     * whatever they mark carries to the next waypoint sent. A run of detours belongs to the
     * segment and lane of the operator waypoint after it.
     *
     * @returns {{ goals: MissionPlan_Goal[], segments: MissionPlan_Segment[] }} Goals and segments for the MissionPlan
     */
    private buildPlan(): { goals: MissionPlan_Goal[]; segments: MissionPlan_Segment[] } {
        const goals: MissionPlan_Goal[] = [];
        const segments: MissionPlan_Segment[] = [
            { start_goal_index: 0, ...cloneDeep(this.firstSegment) },
        ];
        let heldSegment: SegmentParams | undefined;
        let heldLaneStart = false;
        let detourRunStart: number | undefined;

        for (const waypoint of this.waypoints) {
            if (waypoint.getSegmentStart()) heldSegment = waypoint.getSegmentStart();
            if (waypoint.getIsLaneStart()) heldLaneStart = true;
            if (waypoint.getIsSuppressed()) continue;
            if (waypoint.getIsDetour()) {
                detourRunStart ??= goals.length;
                goals.push(waypoint.packageWaypointForHub());
                continue;
            }

            const start = detourRunStart ?? goals.length;
            detourRunStart = undefined;
            const open = segments[segments.length - 1];
            if (heldSegment) {
                // A segment opening where the previous one opened means that one has no goals
                const segment = { start_goal_index: start, ...cloneDeep(heldSegment) };
                if (open.start_goal_index === start) segments[segments.length - 1] = segment;
                else segments.push(segment);
            } else if (heldLaneStart && start > open.start_goal_index) {
                open.lane_start_goal_indices = [...(open.lane_start_goal_indices ?? []), start];
            }
            heldSegment = undefined;
            heldLaneStart = false;
            goals.push(waypoint.packageWaypointForHub());
        }

        return { goals, segments };
    }

    /**
     * Creates a mission object from serialized mission data
     *
     * @param {string} serializedMission Serialized Mission data to transform to Mission object
     * @returns {Mission} mission Resulting Mission object
     */
    static fromJSON(serializedMission: string): Mission {
        const mission = Object.assign(new Mission(), serializedMission);
        mission.firstSegment = cloneDeep(mission.firstSegment ?? {});
        mission.waypoints = (mission.waypoints ?? []).map((serializedWaypoint: any) => {
            const waypoint = Object.assign(
                new MissionWaypoint(serializedWaypoint.location),
                serializedWaypoint,
            );
            if (serializedWaypoint.segmentStart) {
                waypoint.setSegmentStart(cloneDeep(serializedWaypoint.segmentStart));
            }
            if (serializedWaypoint.task) {
                waypoint.setTask(Object.assign(new Task(), serializedWaypoint.task));
            }
            return waypoint;
        });
        mission.promoteFirstMarker();
        return mission;
    }
}
