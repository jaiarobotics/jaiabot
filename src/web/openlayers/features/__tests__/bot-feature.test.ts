import { HealthState } from "@proto/goby/middleware/protobuf/coroner";
import { Circle, Style } from "ol/style";
import { bots } from "../../../data/bots/bots";
import { jaiaGlobal } from "../../../data/jaia_global/jaia-global";
import { NodeTypes } from "../../../types/jaia-system-types";
import { botLayer } from "../../layers/vector/bot-layer";

afterEach(() => {
    bots.getBots().clear();
    botLayer.setHealthRings();
    jaiaGlobal.setSelectedNode({ type: NodeTypes.NONE, id: -1 });
});

test("workspace rings follow reported health and preserve the selected marker", () => {
    bots.setBot({
        bot_status: {
            bot_id: 3,
            location: { lat: 41, lon: -71 },
            health_state: HealthState.HEALTH__DEGRADED,
        },
        status_age: 0,
    });
    const theme = document.createElement("div").style;
    theme.setProperty("--bot-warning", "orange");
    theme.setProperty("--bot-error", "red");
    const styles = () =>
        botLayer.getVectorLayer().getSource().getFeatures()[0].getStyle() as Style[];
    const ring = () =>
        styles()
            .find((style) => style.getImage() instanceof Circle)
            ?.getImage() as Circle;
    botLayer.setHealthRings(theme);
    expect(ring().getStroke().getColor()).toBe("orange");
    jaiaGlobal.setSelectedNode({ type: NodeTypes.BOT, id: 3 });
    const bot = bots.getBot(3);
    bot.setHealthState(HealthState.HEALTH__FAILED);
    botLayer.updateFeatures();
    expect(ring().getStroke().getColor()).toBe("red");
    expect(styles()[0].getText().getText()).toBe("3");
    bot.setHealthState(HealthState.HEALTH__OK);
    botLayer.updateFeatures();
    expect(ring()).toBeUndefined();
    bot.setHealthState(HealthState.HEALTH__FAILED);
    bot.setStatusAge(40_000_000);
    botLayer.updateFeatures();
    expect(ring()).toBeUndefined();
    bot.setStatusAge(0);
    botLayer.setHealthRings();
    expect(ring()).toBeUndefined();
});
