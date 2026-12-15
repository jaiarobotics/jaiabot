import { Circle, Stroke, Style } from "ol/style";
import { HealthState } from "@proto/goby/middleware/protobuf/coroner";
import JaiaVectorLayer from "./jaia-vector-layer";
import { bots } from "../../../data/bots/bots";
import { LayerTitles } from "../../../types/openlayers-types";
import { generateBotFeature } from "../../features/bot-feature";
import { layersZIndexes } from "../zindex";

class BotLayer extends JaiaVectorLayer {
    private rings = new Map<HealthState, Style>();

    constructor() {
        super(LayerTitles.BOT_LAYER, layersZIndexes.get(LayerTitles.BOT_LAYER));
    }

    setHealthRings(theme?: CSSStyleDeclaration) {
        this.rings.clear();
        if (theme) {
            const add = (state: HealthState, variable: string) => {
                const color = theme.getPropertyValue(variable).trim();
                if (!color) return;
                const stroke = new Stroke({ color, width: 4 });
                this.rings.set(
                    state,
                    new Style({ image: new Circle({ radius: 34, stroke }), zIndex: -1 }),
                );
            };
            add(HealthState.HEALTH__DEGRADED, "--bot-warning");
            add(HealthState.HEALTH__FAILED, "--bot-error");
        }
        this.updateFeatures();
    }

    override updateFeatures() {
        let source = this.getVectorLayer().getSource();
        source.clear();
        for (let [botID, bot] of bots.getBots()) {
            const ring = bot.isCommsDropped() ? undefined : this.rings.get(bot.getHealthState());
            const botFeature = generateBotFeature(botID, ring);
            source.addFeature(botFeature);
        }
    }
}

export const botLayer = new BotLayer();
