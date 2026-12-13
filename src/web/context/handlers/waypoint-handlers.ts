import { jaiaGlobal } from "../../data/jaia_global/jaia-global";
import { missionSet } from "../../data/mission_set/mission-set";
import { GridPlanningStates } from "../../data/survey_planner/grid-plan";
import { gridLayer } from "../../openlayers/layers/vector/grid-layer";
import { missionLayer } from "../../openlayers/layers/vector/mission-layer";
import { handleMapModeChange } from "../../openlayers/maps/map";
import { NodeTypes } from "../../types/jaia-system-types";
import {
    JaiaContextType,
    JaiaAction,
    ButtonNames,
    TaskPacketVisibility,
    WaypointSections,
} from "../../types/context-types";
import { MapModes } from "../../types/openlayers-types";
import { jaia_rest_api } from "../../utils/jaia-rest-api";
import { refreshTaskPacketsForWindow } from "../../jcc/polling";
import { UNASSIGNED_ID } from "../../utils/constants";
import { isAtWaypointLimit } from "../../utils/routing/placement";
import { syncTaskLayers } from "./handler-utils";

/**
 * Makes call to add waypoint if mission is in edit mode
 *
 * @param {JaiaContextType} mutableState State object ref for making modifications
 * @param {JaiaAction} action including location with Lat/lon of the click
 * @returns {JaiaContextType} Updated mutable state object
 */
export function handleAddWaypoint(mutableState: JaiaContextType, action: JaiaAction) {
    const missionIDInEditMode = missionSet.getMissionIDInEditMode();

    if (missionIDInEditMode !== UNASSIGNED_ID) {
        const mission = missionSet.getMission(missionIDInEditMode);
        // The limit is normally checked before dispatch
        if (!action.location || isAtWaypointLimit(mission)) return mutableState;
        if (action.insertSide) {
            const { missionID, waypointNum } = jaiaGlobal.getSelectedWaypoint();
            const anchor = mission.getWaypoint(waypointNum);
            if (missionID !== missionIDInEditMode || !anchor || anchor.getIsDetour())
                return mutableState;
            mission.insertWaypoint(waypointNum, action.insertSide, action.location);
            jaiaGlobal.setSelectedWaypoint({
                missionID,
                waypointNum: waypointNum + (action.insertSide === "after" ? 1 : 0),
                isMoveable: false,
            });
            mutableState.visibleWaypointSection = WaypointSections.TASK;
        } else {
            mission.addWaypoint(action.location);
        }
    }

    missionLayer.updateFeatures();
    return mutableState;
}

/**
 * Makes call to remove a waypoint from a mission
 *
 * @param {JaiaContextType} mutableState State object ref for making modifications
 * @returns {JaiaContextType} Updated mutable state object
 */
export function handleDeleteWaypoint(mutableState: JaiaContextType, action?: JaiaAction) {
    const selectedWaypoint = jaiaGlobal.getSelectedWaypoint();
    const mission = missionSet.getMission(selectedWaypoint.missionID);

    if (action?.returnToMissions && jaiaGlobal.getMapMode() === MapModes.CONSTANT_HEADING_SELECT) {
        handleMapModeChange(MapModes.DEFAULT);
    }
    mission.deleteWaypoint(selectedWaypoint.waypointNum);
    if (action?.returnToMissions) mission.setStationkeepSpeed(mission.getTransitSpeed());
    jaiaGlobal.setSelectedWaypoint({
        waypointNum: UNASSIGNED_ID,
        missionID: UNASSIGNED_ID,
        isMoveable: false,
    });

    mutableState.visiblePanel = action?.returnToMissions
        ? ButtonNames.MISSIONS_PANEL
        : ButtonNames.NONE;

    missionLayer.updateFeatures();
    return mutableState;
}

/**
 * Makes the calls to move a waypoint to a user set location
 *
 * @param {JaiaContextType} mutableState State object ref for making modifications
 * @param {JaiaAction} action including location New location of the waypoint
 * @returns {JaiaContextType} Updated mutable state object
 */
export function handleMoveWaypoint(mutableState: JaiaContextType, action: JaiaAction) {
    if (!action.location) return mutableState;

    const selectedWaypoint = action.clickedWaypoint ?? jaiaGlobal.getSelectedWaypoint();
    const mission = missionSet.getMission(selectedWaypoint.missionID);
    if (
        action.clickedWaypoint &&
        (missionSet.getMissionIDInEditMode() !== selectedWaypoint.missionID ||
            mission?.getWaypoint(selectedWaypoint.waypointNum)?.getIsDetour() !== false)
    )
        return mutableState;
    mission.moveWaypoint(selectedWaypoint.waypointNum, action.location);
    missionLayer.updateFeatures();
    return mutableState;
}

/**
 * Updates the task associated with a waypoint based on the operator's selection
 *
 * @param {JaiaContextType} mutableState State object ref for making modifications
 * @param {JaiaAction} action including taskType Name of the task selected
 * @returns {JaiaContextType} Updated mutable state object
 */
export function handleSelectTask(mutableState: JaiaContextType, action: JaiaAction) {
    if (action.task) {
        action.task.setType(action.taskType);
    }

    missionLayer.updateFeatures();

    return mutableState;
}

/**
 * Makes call to update the parameters of a task based on user input
 *
 * @param {JaiaContextType} mutableState State object ref for making modifications
 * @param {JaiaAction} action including taskParameterPair with name of input and its value
 * @returns {JaiaContextType} Updated mutable state object
 */
export function handleChangeTaskParameter(mutableState: JaiaContextType, action: JaiaAction) {
    for (const taskParameterPair of action.taskParameterPairs) {
        action.task.setParameter(taskParameterPair);
    }

    if (action.task.getIsSurveyTask()) {
        gridLayer.finalizeGrid();
    } else {
        missionLayer.updateFeatures();
    }

    return mutableState;
}

/**
 * Makes call to update the dive parameters based on the toggle state
 *
 * @param {JaiaContextType} mutableState State object ref for making modifications
 * @returns {JaiaContextType} Updated mutable state object
 */
export function handleToggleBottomDive(mutableState: JaiaContextType, action: JaiaAction) {
    action.task.setIsBottomDive(!action.task.getIsBottomDive());
    return mutableState;
}

/**
 * Makes call to update the useHydrophone property based on the toggle state
 *
 * @param {JaiaContextType} mutableState State object ref for making modifications
 * @param {JaiaAction} action Provides access to the task
 * @returns {JaiaContextType} Updated mutable state object
 */
export function handleToggleHydrophone(mutableState: JaiaContextType, action: JaiaAction) {
    action.task.setUseHydrophone(!action.task.getUseHydrophone());
    missionLayer.updateFeatures();
    // Refresh the grid to show icon updates
    if (
        jaiaGlobal.getMapMode() === MapModes.SURVEY_PLANNING &&
        mutableState.gridPlan.getState() !== GridPlanningStates.ACCEPTING_START_TASK
    ) {
        gridLayer.finalizeGrid();
    }
    return mutableState;
}

/**
 * Updates the map mode when the constant heading select on map toggle is clicked
 *
 * @param {JaiaContextType} mutableState State object ref for making modifications
 * @param {JaiaAction} action Provides access to the task
 * @returns {JaiaContextType} Updated mutable state object
 */
export function handleToggleConstantHeadingSelect(
    mutableState: JaiaContextType,
    action: JaiaAction,
) {
    const currentMapMode = jaiaGlobal.getMapMode();
    let updatedMapMode = MapModes.DEFAULT;

    if (action.task.getIsSurveyTask()) {
        if (currentMapMode !== MapModes.SURVEY_CONSTANT_HEADING_SELECT) {
            updatedMapMode = MapModes.SURVEY_CONSTANT_HEADING_SELECT;
        } else {
            updatedMapMode = MapModes.SURVEY_PLANNING;
        }
    }

    if (!action.task.getIsSurveyTask() && currentMapMode !== MapModes.CONSTANT_HEADING_SELECT) {
        updatedMapMode = MapModes.CONSTANT_HEADING_SELECT;
        jaiaGlobal.getSelectedWaypoint().isMoveable = false;
    }

    handleMapModeChange(updatedMapMode);
    mutableState.jaiaGlobal.setMapMode(updatedMapMode);
    return mutableState;
}

/**
 * Makes api calls to exclude + include task packets
 *
 * @param {JaiaContextType} mutableState State object ref for making modifications
 * @returns {JaiaContextType} Updated mutable state object
 */
export function handleChangeTaskPacketVisibility(
    mutableState: JaiaContextType,
    action: JaiaAction,
) {
    const include = action.taskPacketVisibility === TaskPacketVisibility.INCLUDE;
    jaia_rest_api
        .request({
            target: {
                all: true,
            },
            task_packet_include: {
                task_packet_id: action.taskPacketID,
                include: include,
            },
        })
        .then(() => refreshTaskPacketsForWindow())
        .catch((error) => console.error(error));
    return mutableState;
}

/**
 * Makes call to update the coordinate system in the app
 *
 * @param {JaiaContextType} mutableState State object ref for making modifications
 * @param {JaiaAction} action Holds the selected coordinate system
 * @returns {JaiaContextType} Updated mutable state object
 */
export function handleChangeCoordinateSystem(mutableState: JaiaContextType, action: JaiaAction) {
    jaiaGlobal.setCoordinateSystem(action.coordinateSystem);
    return mutableState;
}
