// React
import { useContext } from "react";

// Jaia
import MissionSets from "./MissionSets";
import MissionsList from "./MissionsList/MissionsList";
import DeleteMissionButton from "../../components/__buttons__/DeleteMissionButton/DeleteMissionButton";
import MissionSpeedSliders from "./MissionSpeedSliders/MissionSpeedSliders";
import MissionSetStorageButton from "./MissionSetStorage/MissionSetStorageButton";
import MissionSetEditorButton from "./MissionSetEditor/MissionSetEditorButton";
import RouteNotice from "../RoutingPanel/RouteNotice";
import MissionSetRoutingButton from "./MissionSetRoutingButton/MissionSetRoutingButton";
import { JaiaContext, JaiaDispatchContext } from "../../context/JaiaContext";
import { JaiaActions } from "../../context/jaia-actions";
import { MDI_BUTTON_SIZE } from "../../utils/constants";
import { scrollMissionsList } from "../../utils/style";
import { buildZoneGeometry } from "../../utils/routing/router";
import { getRoutingLevel } from "../../utils/routing/routing-status";

// MUI | MDI
import Button from "@mui/material/Button";
import Icon from "@mdi/react";
import { mdiAutoFix, mdiPlus } from "@mdi/js";

import "./MissionsPanel.less";

/**
 * Renders a panel for operators to manage missions
 */
export default function MissionsPanel({ workspace = false }) {
    const jaiaContext = useContext(JaiaContext);
    const jaiaDispatch = useContext(JaiaDispatchContext);

    /**
     * Dispatches the action to create a new mission when an operator clicks the add mission button
     *
     * @returns {void}
     */
    const handleAddMissionClick = () => {
        jaiaDispatch({ type: JaiaActions.ADD_MISSION });
        scrollMissionsList();
    };

    /**
     * Dispatches the action to assign available Bots to open missions when an operator selects the magic wand button
     *
     * @returns {void}
     */
    const handleAutoAssignClick = () => {
        jaiaDispatch({ type: JaiaActions.AUTO_ASSIGN_MISSIONS });
    };

    /**
     * Dispatches action to update the mission set name
     *
     * @param {string} name Input entered by operator
     * @returns {void}
     */
    const handleNameChange = (name: string) => {
        jaiaDispatch({
            type: JaiaActions.CHANGE_MISSION_SET_NAME,
            missionSetName: name,
        });
    };

    const geometry = buildZoneGeometry(jaiaContext.exclusionZoneSet.getZones());
    const routingLevels = new Map(
        Array.from(jaiaContext.missionSet.getMissions().values(), (mission) => [
            mission.getMissionID(),
            getRoutingLevel(mission, geometry),
        ]),
    );

    const hasSets =
        jaiaContext.missionSet.getMissions().size || jaiaContext.inactiveMissionSets?.length;
    const nameInput = jaiaContext.missionSet.getMissions().size > 0 && (
        <input
            className="set-name"
            aria-label="Mission set name"
            placeholder="Mission set name"
            value={jaiaContext.missionSet.getName()}
            onChange={(event) => handleNameChange(event.target.value)}
        />
    );
    return (
        <div className="jaia-panel missions-panel">
            <div className="missions-panel-title">
                <div className="jaia-panel-title">{workspace ? "Mission sets" : "Mission Set"}</div>
                {!workspace && <MissionSetRoutingButton routingLevels={routingLevels} />}
            </div>
            {workspace ? (
                <>
                    <MissionSets>
                        <RouteNotice levels={routingLevels} />
                        <MissionsList workspace routingLevels={routingLevels} />
                    </MissionSets>
                    {!hasSets && (
                        <p className="route-summary">
                            Create a mission in Planner or load a saved set.
                        </p>
                    )}
                </>
            ) : (
                <>
                    <MissionSpeedSliders />
                    <div className="jaia-button-row">
                        <Button
                            className="jaia-button"
                            aria-label="add-mission"
                            onClick={handleAddMissionClick}
                        >
                            <Icon path={mdiPlus} size={MDI_BUTTON_SIZE} title="Add mission" />
                        </Button>
                        <DeleteMissionButton deleteAll={true} />
                        <MissionSetStorageButton
                            missionSetName={jaiaContext.missionSet.getName()}
                        />
                        <MissionSetEditorButton />
                        <Button
                            className="jaia-button"
                            aria-label="auto-assign-bots"
                            onClick={handleAutoAssignClick}
                        >
                            <Icon
                                path={mdiAutoFix}
                                size={MDI_BUTTON_SIZE}
                                title="Auto assign Bots"
                            />
                        </Button>
                    </div>
                    {nameInput}
                    <MissionsList routingLevels={routingLevels} />
                </>
            )}
        </div>
    );
}
