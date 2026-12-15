import { useContext } from "react";

import DetailsAccordion from "../DetailsAccordion/DetailsAccordion";
import { JaiaContext } from "../../../context/JaiaContext";
import { BotAccordionNames, JaiaContextType } from "../../../types/context-types";

import Bot from "../../../data/bots/bot";
import { getStatusAgeClassName } from "../bot-details";

import { convertMicrosecondsToSeconds } from "../../../shared/Utilities";

interface Props {
    bot: Bot;
}

function formatLinkName(link: string) {
    return link.replace("LINK_", "").replaceAll("_", " ");
}

export default function CommLinks(props: Props) {
    const jaiaContext: JaiaContextType = useContext(JaiaContext);

    const bot = props.bot;

    return (
        <DetailsAccordion
            botAccordionName={BotAccordionNames.COMM_LINKS}
            title="Comm Links"
            expanded={jaiaContext.botAccordionStates.commLinks}
        >
            <table>
                <tbody>
                    {bot.getActiveLinkStatusAges().length > 0 ? (
                        bot.getActiveLinkStatusAges().map((linkStatusAge) => (
                            <tr
                                key={linkStatusAge.link}
                                className={getStatusAgeClassName(
                                    linkStatusAge.age,
                                    bot.isCommsDropped(),
                                )}
                            >
                                <td>{formatLinkName(linkStatusAge.link)}</td>
                                <td>{`${convertMicrosecondsToSeconds(linkStatusAge.age).toFixed(0)} s`}</td>
                            </tr>
                        ))
                    ) : (
                        <tr>
                            <td>No active links</td>
                            <td>N/A</td>
                        </tr>
                    )}
                </tbody>
            </table>
        </DetailsAccordion>
    );
}
