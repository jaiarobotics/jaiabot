import React, { useContext, useEffect } from "react";

// Jaia Imports
import HealthRow from "./HealthRow/HealthRow";
import QuickLook from "./QuickLook/QuickLook";
import BotCommands from "./BotCommands/BotCommands";
import CommLinks from "./CommLinks/CommLinks";
import BotData from "./BotData/BotData";
import DetailsAccordion from "./DetailsAccordion/DetailsAccordion";
import DeleteMissionButton from "../../components/__buttons__/DeleteMissionButton/DeleteMissionButton";
import { JaiaContext, JaiaDispatchContext } from "../../context/JaiaContext";
import { JaiaContextType, JaiaAction } from "../../types/context-types";
import { JaiaActions } from "../../context/jaia-actions";

import StopButton from "../../components/__buttons__/StopButton/StopButton";
import StartMissionButton from "../../components/__buttons__/StartMissionButton/StartMissionButton";

import { BotAccordionNames } from "../../types/context-types";
import { UNASSIGNED_ID } from "../../utils/constants";

import { missionsManager } from "../../data/missions_manager/missions-manager";

import { addDropdownListener } from "../../utils/style";

import "./BotDetails.less";

export default function BotDetails() {
    const jaiaContext: JaiaContextType = useContext(JaiaContext);
    const jaiaDispatch: React.Dispatch<JaiaAction> = useContext(JaiaDispatchContext);

    useEffect(() => addDropdownListener("accordion-container", "bot-details-accordions-container"));

    const hub = jaiaContext.hubs.getHubs().values().next()?.value;
    const botID = jaiaContext.jaiaGlobal.getSelectedNode().id;
    const bot = jaiaContext.bots.getBot(botID);
    if (!bot || !hub) {
        return;
    }

    const missionID = missionsManager.getMissionID(botID);
    const mission = jaiaContext.missionSet.getMission(missionID);

    /**
     * Dispatches an action to close the Bot details panel
     *
     * @returns {void}
     */
    function handleCloseDetailsPanel() {
        jaiaDispatch({ type: JaiaActions.CLOSED_DETAILS });
    }

    return (
        <React.Fragment>
            <div className="node-details">
                <div className="details-heading">
                    <div className="title-bar">
                        <h2>{`Bot ${botID}`}</h2>
                        <h4>
                            {missionID === UNASSIGNED_ID ? "No Mission" : `Mission ${missionID}`}
                        </h4>
                        <div
                            className="close-button"
                            onClick={() => {
                                handleCloseDetailsPanel();
                            }}
                        >
                            ⨯
                        </div>
                    </div>
                    <div className="details-toolbar">
                        <StopButton bot={bot} />
                        <StartMissionButton
                            bot={bot}
                            mission={mission}
                            missionSetName={jaiaContext.missionSet.getName()}
                        />
                        <DeleteMissionButton
                            deleteAll={false}
                            missionID={mission?.getMissionID()}
                        />
                    </div>
                </div>
                <div className="accordions-container" id="bot-details-accordions-container">
                    <QuickLook bot={bot} hub={hub} />
                    <BotCommands bot={bot} />
                    <DetailsAccordion
                        botAccordionName={BotAccordionNames.HEALTH}
                        title="Health"
                        expanded={jaiaContext.botAccordionStates.health}
                    >
                        <HealthRow node={bot} />
                    </DetailsAccordion>
                    <CommLinks bot={bot} />
                    <BotData bot={bot} />
                </div>
            </div>
        </React.Fragment>
    );
}
