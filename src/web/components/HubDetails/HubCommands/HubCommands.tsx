import { useContext } from "react";

import DetailsAccordion from "../../BotDetails/DetailsAccordion/DetailsAccordion";
import SystemButton from "../../__buttons__/SystemButton/SystemButton";
import { JaiaContext } from "../../../context/JaiaContext";
import { HubAccordionNames, JaiaContextType } from "../../../types/context-types";
import { SystemButtonTypes } from "../../../types/jaia-system-types";

import Hub from "../../../data/hubs/hub";

interface Props {
    hub: Hub;
}

export default function HubCommands(props: Props) {
    const jaiaContext: JaiaContextType = useContext(JaiaContext);

    return (
        <DetailsAccordion
            hubAccordionName={HubAccordionNames.COMMANDS}
            title="Commands"
            expanded={jaiaContext.hubAccordionStates.commands}
            detailsClassName="accordion-details-buttons"
        >
            <SystemButton node={props.hub} type={SystemButtonTypes.SHUTDOWN} />
            <SystemButton node={props.hub} type={SystemButtonTypes.REBOOT} />
            <SystemButton node={props.hub} type={SystemButtonTypes.RESTART_SERVICES} />
        </DetailsAccordion>
    );
}
