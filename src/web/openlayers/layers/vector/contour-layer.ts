import JaiaVectorLayer from "./jaia-vector-layer";
import { LayerTitles } from "../../../types/openlayers-types";
import { layersZIndexes } from "../zindex";
import { taskPackets } from "../../../data/task_packets/task-packets";
import { taskPacketFilter } from "../../../data/task_packets/task-packet-filter";
import { generateContourFeatures } from "../../features/contour-feature";
import { jaia_rest_api, JaiaRESTAPIError } from "../../../utils/jaia-rest-api";
import { warning } from "../../../utils/notifications";

// Minimum bottom dives the backend needs to generate contours (pyjaia/contours.py)
const MIN_BOTTOM_DIVES = 3;

class ContourLayer extends JaiaVectorLayer {
    // Increments per request so a slower earlier response can't overwrite a newer one
    private latestRequest = 0;
    // This layer updates on every poll, so a persisting API error is reported once, not per poll
    private reportedError?: string;

    constructor() {
        super(LayerTitles.CONTOUR_LAYER, layersZIndexes.get(LayerTitles.CONTOUR_LAYER));
    }

    override updateFeatures() {
        const includedTaskPackets = taskPacketFilter.filter(taskPackets.getIncludedTaskPackets());
        // Too few bottom dives to contour -> clear the layer and skip the request so the
        // backend isn't asked to contour a set it can't use on every poll. Bump latestRequest
        // so a response still in flight can't repaint the cleared layer.
        const bottomDiveCount = includedTaskPackets.filter(
            (taskPacket) => taskPacket.dive?.bottom_dive,
        ).length;
        if (bottomDiveCount < MIN_BOTTOM_DIVES) {
            this.latestRequest += 1;
            this.getVectorLayer().getSource()?.clear();
            return;
        }
        // Contour only the packets shown on the map.
        const requestID = ++this.latestRequest;
        jaia_rest_api
            .geojson_request({
                target: {
                    all: true,
                },
                depth_contours: {
                    packets: includedTaskPackets,
                },
            })
            .then((geoJSON) => {
                if (requestID !== this.latestRequest) {
                    return;
                }
                this.reportedError = undefined;
                const features = generateContourFeatures(geoJSON);
                const source = this.getVectorLayer().getSource();
                source?.clear();
                source?.addFeatures(features);
            })
            .catch((error) => {
                console.error(error);
                if (requestID !== this.latestRequest) {
                    return;
                }
                if (error instanceof JaiaRESTAPIError && error.message !== this.reportedError) {
                    this.reportedError = error.message;
                    warning(`Depth contours could not be generated (${error.message})`);
                }
            });
    }
}

export const contourLayer = new ContourLayer();

contourLayer.getVectorLayer().setOpacity(0.9);
