import { useContext } from "react";

import DetailsAccordion from "../DetailsAccordion/DetailsAccordion";
import { JaiaContext } from "../../../context/JaiaContext";
import { BotAccordionNames, JaiaContextType } from "../../../types/context-types";
import { MissionStatus } from "../../../types/jaia-system-types";
import { DETAILS_DECIMALS } from "../../../utils/constants";

import Bot from "../../../data/bots/bot";
import Hub from "../../../data/hubs/hub";
import {
    getDistanceToHub,
    getStatusAgeClassName,
    getBotOffloadPercent,
    getRepeatProgress,
    getDistToWaypoint,
    isBotLogging,
} from "../bot-details";

import { convertMicrosecondsToSeconds } from "../../../shared/Utilities";

interface Props {
    bot: Bot;
    hub: Hub;
}

export default function QuickLook(props: Props) {
    const jaiaContext: JaiaContextType = useContext(JaiaContext);

    const bot = props.bot;
    const activeMissionPlan = bot.getActiveMissionPlan();
    const missionStatus: MissionStatus = bot.getMissionStatus();

    return (
        <DetailsAccordion
            botAccordionName={BotAccordionNames.QUICKLOOK}
            title="Quick Look"
            expanded={jaiaContext.botAccordionStates.quickLook}
        >
            <table>
                <tbody>
                    <tr className={getStatusAgeClassName(bot.getStatusAge(), bot.isCommsDropped())}>
                        <td>Status Age</td>
                        <td>{convertMicrosecondsToSeconds(bot.getStatusAge()).toFixed(0)} s</td>
                    </tr>
                    <tr>
                        <td>Mission State</td>
                        <td style={{ whiteSpace: "pre-line" }}>
                            {missionStatus?.missionState?.replaceAll("__", "\n") +
                                getBotOffloadPercent(
                                    bot.getBotID(),
                                    jaiaContext.hubs.getHubs().values(),
                                )}
                        </td>
                    </tr>
                    <tr>
                        <td>Battery</td>
                        <td>{bot.getBatteryPercent()?.toFixed(DETAILS_DECIMALS) + "%"}</td>
                    </tr>
                    <tr>
                        <td>Repeat Number</td>
                        <td style={{ whiteSpace: "pre-line" }}>
                            {getRepeatProgress(
                                activeMissionPlan ? (activeMissionPlan.repeats ?? 1) : undefined,
                                missionStatus,
                            )}
                        </td>
                    </tr>
                    <tr>
                        <td>Target Waypoint</td>
                        <td style={{ whiteSpace: "pre-line" }}>
                            {missionStatus.targetWaypoint ?? "N/A"}
                        </td>
                    </tr>
                    <tr>
                        <td>Waypoint Distance</td>
                        <td style={{ whiteSpace: "pre-line" }}>
                            {getDistToWaypoint(missionStatus)}
                        </td>
                    </tr>
                    <tr>
                        <td>Hub Distance</td>
                        <td>
                            {getDistanceToHub(
                                bot.getBotSensors().getGPS(),
                                props.hub.getHubSensors().getGPS(),
                            )}{" "}
                            m
                        </td>
                    </tr>
                    <tr>
                        <td>Wi-Fi Link Quality</td>
                        <td>{bot.getWifiLinkQuality() ?? "N/A"}</td>
                    </tr>
                    <tr>
                        <td>Data Logging</td>
                        <td>
                            {isBotLogging(missionStatus?.missionState).toString().toUpperCase()}
                        </td>
                    </tr>
                </tbody>
            </table>
        </DetailsAccordion>
    );
}
