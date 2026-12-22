import JaiaVectorLayer from "./jaia-vector-layer";
import { LayerTitles } from "../../../types/openlayers-types";
import { layersZIndexes } from "../zindex";
import { pamEvents } from "../../../data/pam_events/pam-events";
import { generatePamEventFeature } from "../../features/pam-event-feature";

class PamEventLayer extends JaiaVectorLayer {
    constructor() {
        super(LayerTitles.PAM_EVENT_LAYER, layersZIndexes.get(LayerTitles.PAM_EVENT_LAYER));
    }

    override updateFeatures() {
        const source = this.getVectorLayer().getSource();
        source.clear();
        for (const event of pamEvents.getEvents()) {
            if (event.location) {
                source.addFeature(generatePamEventFeature(event));
            }
        }
    }
}

export const pamEventLayer = new PamEventLayer();
