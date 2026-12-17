import { BotStatus } from "@proto/jaiabot/messages/jaia_dccl";
import { Point } from "ol/geom";
import { fromLonLat } from "ol/proj";
import { Feature, Map } from "ol";
import * as Styles from "./Styles";
import { formatNumber, safeHtml } from "./Html";

interface Properties {
    map: Map;
    botId: number;
    lonLat: number[];
    heading: number;
    courseOverGround: number;
}

export function createBotFeature(properties: Properties) {
    const projection = properties.map.getView().getProjection();

    const feature = new Feature({
        name: properties.botId,
        geometry: new Point(fromLonLat(properties.lonLat, projection)),
    });

    feature.setProperties(properties);
    feature.setStyle(Styles.botMarker);

    return feature;
}

interface BotOtherProperties {
    desiredHeading?: number;
}

export function botPopupHTML(bot: BotStatus, properties: BotOtherProperties) {
    var desiredHeadingRow = safeHtml``;

    if (properties.desiredHeading != null) {
        desiredHeadingRow = safeHtml`
        <tr>
            <th><image src="headingIcon.svg" style="vertical-align: middle; text-align: center;" /></th>
            <th>Desired Heading</th>
            <td>${formatNumber(properties.desiredHeading, 1)}</td>
            <td>deg</td>
        </tr>
        `;
    }

    return safeHtml`
        <h3>Bot ${bot.bot_id}</h3>
        <table>
            <tbody>
                <tr>
                    <th></th>
                    <th>Heading</th>
                    <td>${formatNumber(bot.attitude?.heading, 1)}</td>
                    <td>deg</td>
                </tr>
                ${desiredHeadingRow}
                <tr>
                    <th><image src="courseOverGroundIcon.svg" style="vertical-align: middle; text-align: center;" /></th>
                    <th>Course Over Ground</th>
                    <td>${formatNumber(bot.attitude?.course_over_ground, 1)}</td>
                    <td>deg</td>
                </tr>
            </tbody>
        </table>
    `;
}

export function createBotCourseOverGroundFeature(properties: Properties) {
    const projection = properties.map.getView().getProjection();

    const feature = new Feature({
        name: properties.botId,
        geometry: new Point(fromLonLat(properties.lonLat, projection)),
    });

    feature.setProperties(properties);
    feature.setStyle(Styles.courseOverGroundArrow(properties.courseOverGround));

    return feature;
}

export function createBotDesiredHeadingFeature(properties: Properties) {
    const projection = properties.map.getView().getProjection();

    const feature = new Feature({
        name: properties.botId,
        geometry: new Point(fromLonLat(properties.lonLat, projection)),
    });

    feature.setProperties(properties);
    feature.setStyle(Styles.desiredHeadingArrow);

    return feature;
}

export function createBotHeadingFeature(properties: Properties) {
    const projection = properties.map.getView().getProjection();

    const feature = new Feature({
        name: properties.botId,
        geometry: new Point(fromLonLat(properties.lonLat, projection)),
    });

    feature.setProperties(properties);
    feature.setStyle(Styles.headingArrow(properties.heading));

    return feature;
}
