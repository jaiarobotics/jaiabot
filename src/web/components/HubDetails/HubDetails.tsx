import { useContext, useEffect } from "react";

import HubQuickLook from "./HubQuickLook/HubQuickLook";
import HubCommands from "./HubCommands/HubCommands";
import HubLinks from "./HubLinks/HubLinks";
import DetailsAccordion from "../BotDetails/DetailsAccordion/DetailsAccordion";
import HealthRow from "../BotDetails/HealthRow/HealthRow";
import { JaiaActions } from "../../context/jaia-actions";
import { JaiaContext, JaiaDispatchContext } from "../../context/JaiaContext";
import { HubAccordionNames, JaiaAction } from "../../types/context-types";
import { NodeTypes } from "../../types/jaia-system-types";
import { CLOUD_HUB_ID } from "../../utils/constants";
import { addDropdownListener } from "../../utils/style";

import "./HubDetails.less";

export default function HubDetails() {
    const jaiaContext = useContext(JaiaContext);
    const jaiaDispatch: React.Dispatch<JaiaAction> = useContext(JaiaDispatchContext);

    useEffect(() => {
        addDropdownListener("accordion-container", "hub-details-accordions-container");
    }, []);

    const selectedNode = jaiaContext.jaiaGlobal.getSelectedNode();
    const hub =
        selectedNode.type === NodeTypes.HUB
            ? jaiaContext.hubs.getHub(selectedNode.id)
            : jaiaContext.hubs.getHubs().values().next()?.value;

    if (!hub) {
        return;
    }

    return (
        <div className="node-details">
            <div className="details-heading">
                <div className="title-bar">
                    <h2>{`Hub ${hub.getHubID() === CLOUD_HUB_ID ? "Cloud" : hub.getHubID()}`}</h2>
                    <div
                        className="close-button"
                        onClick={() => jaiaDispatch({ type: JaiaActions.CLOSED_DETAILS })}
                    >
                        ⨯
                    </div>
                </div>
            </div>

            <div className="accordions-container" id="hub-details-accordions-container">
                <HubQuickLook hub={hub} />
                <HubCommands hub={hub} />
                <DetailsAccordion
                    hubAccordionName={HubAccordionNames.HEALTH}
                    title="Health"
                    expanded={jaiaContext.hubAccordionStates.health}
                >
                    <HealthRow node={hub} />
                </DetailsAccordion>
                <HubLinks hub={hub} />
            </div>
        </div>
    );
}
