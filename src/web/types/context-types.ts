import { JaiaActions } from "../context/jaia-actions";
import { MissionSet, MissionSetSnapshot } from "../data/mission_set/mission-set";
import {
    MissionsManager,
    MissionsManagerSnapshot,
} from "../data/missions_manager/missions-manager";
import { GridPlan, GridPlanningStates, GridPanSnapshot } from "../data/survey_planner/grid-plan";
import { RallyPoints, RallyPointsSnapshot } from "../data/rally_points/rally-points";
import { JaiaGlobal, JaiaGlobalSnapshot, RoutingTarget } from "../data/jaia_global/jaia-global";
import {
    ExclusionZone,
    ExclusionZoneSet,
    ExclusionZoneSetSnapshot,
} from "../data/exclusion_zones/exclusion-zone-set";
import { Bots } from "../data/bots/bots";
import { Hubs } from "../data/hubs/hubs";
import { TaskPackets } from "../data/task_packets/task-packets";
import { TaskPacketFilter } from "../data/task_packets/task-packet-filter";
import Task from "../data/tasks/task";
import Waypoint from "../data/waypoints/waypoint";
import {
    SelectedNode,
    SelectedWaypoint,
    SelectedTaskPacket,
    NodeTypes,
    TaskParameterPair,
    CoordinateSystem,
} from "./jaia-system-types";
import { GeographicCoordinate } from "@proto/jaiabot/messages/geographic_coordinate";
import { Command } from "@proto/jaiabot/messages/jaia_dccl";
import { MissionTask_TaskType, Speeds } from "@proto/jaiabot/messages/mission";
import { RerouteOutcome } from "./routing-types";

export interface InactiveMissionSet {
    hidden?: boolean;
    plan: MissionSetSnapshot;
    assignments: MissionsManagerSnapshot;
}

// Type used to capture the JCC context
export interface JaiaContextType {
    bots: Bots;
    hubs: Hubs;
    taskPackets: TaskPackets;
    taskPacketFilter: TaskPacketFilter;
    missionSet: MissionSet;
    inactiveMissionSets?: readonly InactiveMissionSet[];
    activeSetIndex?: number;
    missionSetHidden?: boolean;
    gridPlan: GridPlan;
    rallyPoints: RallyPoints;
    jaiaGlobal: JaiaGlobal;
    missionsManager: MissionsManager;
    exclusionZoneSet: ExclusionZoneSet;

    visibleDetails: NodeTypes;
    visiblePanel: ButtonNames;
    // Outcome of the last reroute or restore
    rerouteReport: RerouteOutcome[] | null;
    visibleWaypointSection: WaypointSections;
    hubAccordionStates: HubAccordionStates;
    botAccordionStates: BotAccordionStates;
    mapLayerAccordionStates: MapLayerAccordionStates;
    missionAccordionStates: { [missionID: number]: boolean };
    previousTick: number;
    previousTaskPacketRevision: number;
}

// snapshot of context data not held in data model
export interface JaiaContextDataSnapshot {
    visibleDetails: NodeTypes;
    visiblePanel: ButtonNames;
    hubAccordionStates: HubAccordionStates;
    botAccordionStates: BotAccordionStates;
    mapLayerAccordionStates: MapLayerAccordionStates;
    missionAccordionStates: { [missionID: number]: boolean };
}

// Snapshot of context excluding polled fields
export interface JaiaSnapshot {
    missionSetSnapshot: MissionSetSnapshot;
    inactiveMissionSets?: readonly InactiveMissionSet[];
    activeSetIndex?: number;
    missionSetHidden?: boolean;
    gridPlanSnapshot: GridPanSnapshot;
    rallyPointsSnapshot: RallyPointsSnapshot;
    jaiaGlobalSnapshot: JaiaGlobalSnapshot;
    missionsManagerSnapshot: MissionsManagerSnapshot;
    jaiaContextDataSnapshot: JaiaContextDataSnapshot;
    exclusionZoneSetSnapshot: ExclusionZoneSetSnapshot;
}

// Type used for actions dispatched to the context provider
export interface JaiaAction {
    type: JaiaActions;
    botID?: number;
    missionID?: number;
    missionIDs?: number[];
    routingTarget?: RoutingTarget;
    rallyID?: number;
    zoneID?: number;

    clickedNode?: SelectedNode;
    openDetails?: boolean;
    insertSide?: "before" | "after";
    returnToMissions?: boolean;
    clickedWaypoint?: SelectedWaypoint;
    clickedTaskPacket?: SelectedTaskPacket;

    waypoint?: Waypoint;
    location?: GeographicCoordinate;
    locations?: GeographicCoordinate[];
    task?: Task;
    taskType?: MissionTask_TaskType;
    taskParameterPairs?: TaskParameterPair[];
    taskPacketID?: string;
    taskPacketVisibility?: TaskPacketVisibility;
    filterStartDate?: Date;
    filterEndDate?: Date;
    deselectedMissionSetKeys?: Set<string>;
    sliderLowerUtime?: number;
    sliderUpperUtime?: number;
    autoFollowUpper?: boolean;
    coordinateSystem?: CoordinateSystem;

    hubAccordionName?: HubAccordionNames;
    botAccordionName?: BotAccordionNames;
    mapLayerAccordionName?: MapLayerAccordionNames;
    panelAction?: PanelActions;
    buttonType?: ButtonTypes;
    buttonName?: ButtonNames;
    isMissionAccordionExpanded?: boolean;
    waypointSection?: WaypointSections;

    vertexIndex?: number;

    command?: Command;
    exclusionZone?: ExclusionZone;
    exclusionZoneSetSnapshot?: ExclusionZoneSetSnapshot;
    missionSpeeds?: Speeds;
    missionRepeats?: number;
    missionSetName?: string;
    exclusionZoneSetName?: string;
    missionSetSnapshot?: MissionSetSnapshot;
    newSet?: boolean;
    inactiveSet?: InactiveMissionSet;
    gridPlanningState?: GridPlanningStates;
}

export const enum HubAccordionNames {
    QUICKLOOK = "quickLook",
    COMMANDS = "commands",
    HEALTH = "health",
    LINKS = "links",
}

export interface HubAccordionStates {
    quickLook: boolean;
    commands: boolean;
    health: boolean;
    links: boolean;
}

export const enum BotAccordionNames {
    QUICKLOOK = "quickLook",
    COMM_LINKS = "commLinks",
    COMMANDS = "commands",
    ADVANCED_COMMANDS = "advanced_commands",
    HEALTH = "health",
    DATA = "data",
    GPS = "gps",
    IMU = "imu",
    SENSOR = "sensor",
}

export interface BotAccordionStates {
    quickLook: boolean;
    commLinks: boolean;
    commands: boolean;
    advancedCommands: boolean;
    health: boolean;
    data: boolean;
    gps: boolean;
    imu: boolean;
    sensor: boolean;
}

export const enum MapLayerAccordionNames {
    BASE_MAPS = "baseMaps",
    BATHYMETRY = "bathymetry",
    MEASUREMENTS = "measurements",
    MISSION = "mission",
    OFFLINE = "offline",
}

export interface MapLayerAccordionStates {
    baseMaps: boolean;
    bathymetry: boolean;
    measurements: boolean;
    mission: boolean;
    offline: boolean;
}

export const enum ButtonTypes {
    PANEL = 1,
    COMMAND = 2,
    MAP_MODE = 3,
}

export const enum ButtonNames {
    NONE = "none",
    ADD_RALLY = "add_rally",
    GO_TO_RALLY = "go_to_rally",
    DATA_OFFLOAD_PANEL = "data_offload_panel",
    HELP_PANEL = "help_panel",
    JAIA_ABOUT_PANEL = "jaia_about_panel",
    MEASURE_TOOL = "measure_tool",
    MISSIONS_PANEL = "missions_panel",
    EXCLUSION_ZONES_PANEL = "exclusion_zones_panel",
    RALLY_PANEL = "rally_panel",
    SETTINGS_PANEL = "settings_panel",
    PLANNER = "planner",
    SURVEY_TOOL = "survey_tool",
    START_ALL_MISSIONS = "start_all_missions",
    TASK_PACKET_FILTER = "task_packet_filter",
    WORKSPACE_MAP = "workspace_map",
    WORKSPACE_TOOLS = "workspace_tools",
    TASK_PACKET_PANEL = "task_packet_panel",
    WAYPOINT_PANEL = "waypoint_panel",
    ZONE_VERTEX_PANEL = "zone_vertex_panel",
    ROUTING_PANEL = "routing_panel",
    DEPTH_MAP_3D = "depth_map_3d",
}

export enum DialogActions {
    NONE = 1,
    CONFIRMED = 2,
}

export enum PanelActions {
    CANCEL = 1,
    DONE = 2,
    CLOSE = 3,
}

export enum TaskPacketVisibility {
    EXCLUDE = 1,
    INCLUDE = 2,
}

export enum WaypointSections {
    NONE = 1,
    LOCATION = 2,
    TASK = 3,
}
