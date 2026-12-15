import { useContext } from "react";

import DetailsAccordion from "../../BotDetails/DetailsAccordion/DetailsAccordion";
import { JaiaContext } from "../../../context/JaiaContext";
import { HubAccordionNames, JaiaContextType } from "../../../types/context-types";

import Hub from "../../../data/hubs/hub";
import {
    convertMicrosecondsToSeconds,
    formatLatitude,
    formatLongitude,
} from "../../../shared/Utilities";

interface Props {
    hub: Hub;
}

/**
 * Provides a class name that corresponds to styles illustrating comms health
 *
 * @param {number} portalStatusAge Time since last communication between hub and tablet
 * @returns {string} Class name that dictates the style of the status age
 */
function getStatusAgeClassName(portalStatusAge: number) {
    const healthFailedTimeout = 30;
    const healthDegradedTimeout = 10;
    const statusAgeSeconds = convertMicrosecondsToSeconds(portalStatusAge);

    if (statusAgeSeconds > healthFailedTimeout) {
        return "health-state-failed";
    }

    if (statusAgeSeconds > healthDegradedTimeout) {
        return "health-state-degraded";
    }

    return "";
}

/**
 * Provides the hub CPU load average for 1, 5, and 15 min intervals
 *
 * @param {Hub} hub Hub to read the load averages from
 * @param {number} timeMins Time interval dictating which load average to return
 * @returns {number | string} Load average for the hub or 'N/A' if an issue arises
 */
function getCPULoadAverage(hub: Hub, timeMins: number) {
    const loads = hub.getLinuxHardwareStatus()?.processor?.loads;

    if (!loads) {
        return "N/A";
    }

    switch (timeMins) {
        case 1:
            return loads.one_min.toFixed(2);
        case 5:
            return loads.five_min.toFixed(2);
        case 15:
            return loads.fifteen_min.toFixed(2);
        default:
            return "N/A";
    }
}

export default function HubQuickLook(props: Props) {
    const jaiaContext: JaiaContextType = useContext(JaiaContext);

    const hub = props.hub;

    return (
        <DetailsAccordion
            hubAccordionName={HubAccordionNames.QUICKLOOK}
            title="Quick Look"
            expanded={jaiaContext.hubAccordionStates.quickLook}
        >
            <table>
                <tbody>
                    <tr>
                        <td>System Time (UTC)</td>
                        <td>{hub.getSystemTime()}</td>
                    </tr>
                    <tr>
                        <td>Latitude</td>
                        <td>{formatLatitude(hub.getHubSensors().getGPS()?.getLat())}</td>
                    </tr>
                    <tr>
                        <td>Longitude</td>
                        <td>{formatLongitude(hub.getHubSensors().getGPS()?.getLon())}</td>
                    </tr>
                    <tr className={getStatusAgeClassName(hub.getStatusAge())}>
                        <td>Status Age</td>
                        <td>{convertMicrosecondsToSeconds(hub.getStatusAge()).toFixed(1)} s</td>
                    </tr>
                    <tr>
                        <td>CPU Load Average (1 min)</td>
                        <td>{getCPULoadAverage(hub, 1)}</td>
                    </tr>
                    <tr>
                        <td>CPU Load Average (5 min)</td>
                        <td>{getCPULoadAverage(hub, 5)}</td>
                    </tr>
                    <tr>
                        <td>CPU Load Average (15 min)</td>
                        <td>{getCPULoadAverage(hub, 15)}</td>
                    </tr>
                    <tr>
                        <td>Wi-Fi Link Quality</td>
                        <td>{hub.getLinuxHardwareStatus()?.wifi?.link_quality_percentage + "%"}</td>
                    </tr>
                </tbody>
            </table>
        </DetailsAccordion>
    );
}
