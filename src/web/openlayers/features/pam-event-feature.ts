import { Point } from "ol/geom";
import { Feature } from "ol";
import { fromLonLat } from "ol/proj";
import { Circle, Fill, Stroke, Style, Text } from "ol/style";

import { view } from "../views/view";
import { MapFeatureTypes } from "../../types/openlayers-types";
import { PamEventReport } from "@proto/jaiabot/messages/jaia_dccl";
import { OpenLayersColors } from "../../style/openlayers/colors";

/**
 * Creates a marker where a bot heard a sound
 *
 * @param {PamEventReport} event Has a location
 * @returns {Feature} Marker to display on the map
 */
export function generatePamEventFeature(event: PamEventReport) {
    const feature = new Feature({
        geometry: new Point(
            fromLonLat([event.location.lon, event.location.lat], view.getProjection()),
        ),
    });
    feature.setStyle(
        new Style({
            image: new Circle({
                radius: 8,
                fill: new Fill({ color: OpenLayersColors.PAM_EVENT }),
                stroke: new Stroke({ color: "white", width: 2 }),
            }),
            text: new Text({
                text: String(event.bot_id),
                font: "bold 9pt sans-serif",
                fill: new Fill({ color: "white" }),
            }),
        }),
    );
    feature.set("type", MapFeatureTypes.PAM_EVENT);
    feature.set("pamEvent", event);
    return feature;
}
