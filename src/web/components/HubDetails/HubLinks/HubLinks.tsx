import { useContext } from "react";

import DetailsAccordion from "../../BotDetails/DetailsAccordion/DetailsAccordion";
import { JaiaContext } from "../../../context/JaiaContext";
import { HubAccordionNames, JaiaContextType } from "../../../types/context-types";
import { getIPPrefix } from "../../../shared/IPPrefix";

import Hub from "../../../data/hubs/hub";

import Button from "@mui/material/Button";
import { Icon } from "@mdi/react";
import { mdiChartLine, mdiWifiCog, mdiWrenchCog } from "@mdi/js";

interface Props {
    hub: Hub;
}

export default function HubLinks(props: Props) {
    const jaiaContext: JaiaContextType = useContext(JaiaContext);

    const routerURL = `http://${getIPPrefix(location.hostname)}.${props.hub.getFleetID()}.1`;

    return (
        <DetailsAccordion
            hubAccordionName={HubAccordionNames.LINKS}
            title="Links"
            expanded={jaiaContext.hubAccordionStates.links}
            detailsClassName="accordion-details-buttons"
        >
            <Button className="jaia-button" onClick={() => window.open("jdv/", "_blank")}>
                <Icon path={mdiChartLine} title="JDV" />
            </Button>

            <Button className="jaia-button" onClick={() => window.open(routerURL, "_blank")}>
                <Icon path={mdiWifiCog} title="Router" />
            </Button>

            <Button className="jaia-button" onClick={() => window.open("jcu/", "_blank")}>
                <Icon path={mdiWrenchCog} title="Upgrade" />
            </Button>
        </DetailsAccordion>
    );
}
