import { useContext } from "react";

import DetailsAccordion from "../DetailsAccordion/DetailsAccordion";
import { JaiaContext } from "../../../context/JaiaContext";
import { BotAccordionNames, JaiaContextType } from "../../../types/context-types";
import { DETAILS_DECIMALS } from "../../../utils/constants";

import Bot from "../../../data/bots/bot";
import BotSensors from "../../../data/bots/bot-sensors";

import { formatLatitude, formatLongitude, formatAttitudeAngle } from "../../../shared/Utilities";

interface Props {
    bot: Bot;
}

interface SensorProps {
    botSensors: BotSensors;
    expanded: boolean;
}

function GPSData(props: SensorProps) {
    const gps = props.botSensors.getGPS();

    return (
        <DetailsAccordion
            botAccordionName={BotAccordionNames.GPS}
            title="GPS"
            expanded={props.expanded}
        >
            <table>
                <tbody>
                    <tr>
                        <td>Latitude</td>
                        <td>{formatLatitude(gps.getLat())}</td>
                    </tr>
                    <tr>
                        <td>Longitude</td>
                        <td>{formatLongitude(gps.getLon())}</td>
                    </tr>
                    <tr>
                        <td>HDOP</td>
                        <td>{gps.getHDOP()?.toFixed(DETAILS_DECIMALS)}</td>
                    </tr>
                    <tr>
                        <td>PDOP</td>
                        <td>{gps.getPDOP()?.toFixed(DETAILS_DECIMALS)}</td>
                    </tr>
                    <tr>
                        <td>Ground Speed</td>
                        <td>{gps.getSpeedOverGround()?.toFixed(DETAILS_DECIMALS)} m/s</td>
                    </tr>
                    <tr>
                        <td>Course Over Ground</td>
                        <td>{gps.getCourseOverGround()?.toFixed(DETAILS_DECIMALS)}</td>
                    </tr>
                </tbody>
            </table>
        </DetailsAccordion>
    );
}

function IMUData(props: SensorProps) {
    const imu = props.botSensors.getIMU();

    return (
        <DetailsAccordion
            botAccordionName={BotAccordionNames.IMU}
            title="IMU"
            expanded={props.expanded}
        >
            <table>
                <tbody>
                    <tr>
                        <td>Heading</td>
                        <td>{formatAttitudeAngle(imu.getHeading())}</td>
                    </tr>
                    <tr>
                        <td>Pitch</td>
                        <td>{formatAttitudeAngle(imu.getPitch())}</td>
                    </tr>
                    <tr>
                        <td>IMU Cal</td>
                        <td>{imu.getCalibrationStatus()}</td>
                    </tr>
                </tbody>
            </table>
        </DetailsAccordion>
    );
}

function SensorData(props: SensorProps) {
    return (
        <DetailsAccordion
            botAccordionName={BotAccordionNames.SENSOR}
            title="Sensors"
            expanded={props.expanded}
        >
            <table>
                <tbody>
                    <tr>
                        <td>Temperature</td>
                        <td>
                            {props.botSensors
                                .getTemperatureSensor()
                                .getTemperature()
                                ?.toFixed(DETAILS_DECIMALS)}{" "}
                            °C
                        </td>
                    </tr>
                    <tr>
                        <td>Depth</td>
                        <td>
                            {props.botSensors
                                .getPressureSensor()
                                .getDepth()
                                ?.toFixed(DETAILS_DECIMALS)}{" "}
                            m
                        </td>
                    </tr>
                </tbody>
            </table>
        </DetailsAccordion>
    );
}

export default function BotData(props: Props) {
    const jaiaContext: JaiaContextType = useContext(JaiaContext);

    const botSensors: BotSensors = props.bot.getBotSensors();
    const accordionStates = jaiaContext.botAccordionStates;

    return (
        <DetailsAccordion
            botAccordionName={BotAccordionNames.DATA}
            title="Data"
            expanded={accordionStates.data}
        >
            <GPSData botSensors={botSensors} expanded={accordionStates.gps} />
            <IMUData botSensors={botSensors} expanded={accordionStates.imu} />
            <SensorData botSensors={botSensors} expanded={accordionStates.sensor} />
        </DetailsAccordion>
    );
}
