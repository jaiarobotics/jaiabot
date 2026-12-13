import cloneDeep from "lodash/cloneDeep";

import { startMissionSet } from "./mission-handlers";
import Task from "../../data/tasks/task";
import { missionSet } from "../../data/mission_set/mission-set";
import { missionsManager } from "../../data/missions_manager/missions-manager";
import { gridPlan, GridPlanningStates } from "../../data/survey_planner/grid-plan";
import { gridLayer } from "../../openlayers/layers/vector/grid-layer";
import { missionLayer } from "../../openlayers/layers/vector/mission-layer";
import { handleMapModeChange, map } from "../../openlayers/maps/map";
import { DEFAULT_MISSION_SET_NAME, MISSION_ENDPOINTS, UNASSIGNED_ID } from "../../utils/constants";
import { MapModes } from "../../types/openlayers-types";
import { MissionTask_TaskType } from "@proto/jaiabot/messages/mission";
import { ButtonNames, JaiaAction, JaiaContextType } from "../../types/context-types";

/**
 * Makes map and grid plan changes based on survey state change
 *
 * @param {JaiaContextType} mutableState State object ref for making modifications
 * @param {JaiaAction} action Includes grid planning state
 * @returns {JaiaContextType} Updated mutable state object
 */
export function handleChangeGridPlanningState(mutableState: JaiaContextType, action: JaiaAction) {
    gridPlan.setState(action.gridPlanningState);

    switch (action.gridPlanningState) {
        case GridPlanningStates.ACCEPTING_GRID_DRAWING:
            // Insert behind pinchzoom + pinchrotate to prevent drag from capturing actions
            map.getInteractions().insertAt(3, gridLayer.createDrawInteraction());
            map.getInteractions().insertAt(4, gridLayer.createDragPanInteraction());
            break;

        case GridPlanningStates.ACCEPTING_TASK:
            map.removeInteraction(gridLayer.getDraw());
            map.removeInteraction(gridLayer.getDragPan());
            gridPlan.setSurveyTask(new Task(true));
            // The lane missions built here are what fitLanesToBots later distributes, so the
            // lane count has to satisfy MAX_LANES_PER_BOT before the grid is finalized rather
            // than after, when shrinking it would orphan the extra lane missions
            gridPlan.clampNumOfLanesToBots();
            gridLayer.finalizeGrid(true);
            break;

        case GridPlanningStates.ACCEPTING_START_TASK:
            gridPlan.setStartTask(new Task(true));
            gridLayer.highlightStartpoint();
            break;

        case GridPlanningStates.ACCEPTING_END_TASK:
            gridPlan.setEndTask(cloneDeep(gridPlan.getSurveyTask()));
            gridLayer.finalizeGrid();
            break;

        case GridPlanningStates.OFFERING_SRP:
            gridLayer.finalizeGrid();
            gridPlan.getSRPTask().setType(MissionTask_TaskType.NONE);
            handleMapModeChange(MapModes.SURVEY_PLANNING);
            break;

        case GridPlanningStates.ACCEPTING_SRP:
            // Update constant heading parameters
            gridPlan.getSRPTask().setType(MissionTask_TaskType.CONSTANT_HEADING);
            break;

        case GridPlanningStates.APPROVED:
            for (const [missionID, mission] of gridPlan.getMissions()) {
                const count = mission.getWaypoints().length;
                for (let i = 0; i < count; i++) {
                    const waypointNum = i + 1;
                    if (i === 0) {
                        mission.setWaypointTask(waypointNum, cloneDeep(gridPlan.getStartTask()));
                    } else if (i === count - 1) {
                        // End mission task
                        continue;
                    } else if (i === count - MISSION_ENDPOINTS) {
                        // End survey task
                        mission.setWaypointTask(waypointNum, cloneDeep(gridPlan.getEndTask()));
                    } else {
                        mission.setWaypointTask(waypointNum, cloneDeep(gridPlan.getSurveyTask()));
                    }
                }
            }
            gridPlan.fitLanesToBots();

            if (gridPlan.getSRPTask().getType() === MissionTask_TaskType.CONSTANT_HEADING) {
                gridPlan.applySafetyReturnParameters();
            }

            if (action.returnToMissions) startMissionSet(mutableState);
            else missionSet.setName(DEFAULT_MISSION_SET_NAME);
            missionSet.setMissions(cloneDeep(gridPlan.getMissions()));
            missionSet.setMissionIDInEditMode(UNASSIGNED_ID);
            missionSet.setNextMissionID(gridPlan.getMissions().size + 1);
            missionSet.setMissionSpeeds(missionSet.getMissionSpeeds());
            missionsManager.clear();
            missionsManager.autoAssign();

            handleMapModeChange(MapModes.DEFAULT);
            mutableState.visiblePanel = action.returnToMissions
                ? ButtonNames.MISSIONS_PANEL
                : ButtonNames.NONE;
            missionLayer.updateFeatures();
            break;
    }
    return mutableState;
}
