import { useContext } from "react";

import DetailsAccordion from "../DetailsAccordion/DetailsAccordion";
import { JaiaContext } from "../../../context/JaiaContext";
import { BotAccordionNames, JaiaContextType } from "../../../types/context-types";
import { SystemButtonTypes } from "../../../types/jaia-system-types";

import SystemButton from "../../__buttons__/SystemButton/SystemButton";
import ActivateButton from "../../__buttons__/ActivateButton/ActivateButton";
import NextTaskButton from "../../__buttons__/NextTaskButton/NextTaskButton";
import DataOffloadButton from "../../__buttons__/DataOffloadButton/DataOffloadButton";
import RemoteControlButton from "../../__buttons__/RemoteControlButton/RemoteControlButton";

import Bot from "../../../data/bots/bot";

interface Props {
    bot: Bot;
}

export default function BotCommands(props: Props) {
    const jaiaContext: JaiaContextType = useContext(JaiaContext);

    const bot = props.bot;

    return (
        <DetailsAccordion
            botAccordionName={BotAccordionNames.COMMANDS}
            title="Commands"
            expanded={jaiaContext.botAccordionStates.commands}
        >
            <div className="accordion-details-buttons bot-commands">
                <ActivateButton bot={bot} />
                <DataOffloadButton bot={bot} />
                <RemoteControlButton bot={bot} />
                <NextTaskButton bot={bot} />
            </div>
            <DetailsAccordion
                botAccordionName={BotAccordionNames.ADVANCED_COMMANDS}
                title="Advanced Commands"
                expanded={jaiaContext.botAccordionStates.advancedCommands}
                detailsClassName="accordion-details-buttons advanced-commands"
            >
                <SystemButton node={bot} type={SystemButtonTypes.SHUTDOWN} />
                <SystemButton node={bot} type={SystemButtonTypes.REBOOT} />
                <SystemButton node={bot} type={SystemButtonTypes.RESTART_SERVICES} />
            </DetailsAccordion>
        </DetailsAccordion>
    );
}
