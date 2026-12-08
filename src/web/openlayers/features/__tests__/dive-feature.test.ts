import { Icon, Style } from "ol/style";
import { asArray } from "ol/color";
import { TaskPacket } from "@proto/jaiabot/messages/jaia_dccl";
import { generateDiveFeature } from "../dive-feature";
import { jaiaGlobal } from "../../../data/jaia_global/jaia-global";
import { OpenLayersColors } from "../../../style/openlayers/colors";
import { MapFeatureTypes } from "../../../types/openlayers-types";

function diveStyle(dive: object) {
    const taskPacket = {
        bot_id: 1,
        start_time: 1_000_000,
        dive: { start_location: { lat: 41.66, lon: -71.27 }, ...dive },
    } as unknown as TaskPacket;
    return generateDiveFeature(taskPacket).getStyle() as Style;
}

function iconColor(style: Style) {
    return Array.from((style.getImage() as Icon).getColor());
}

beforeEach(() => {
    jaiaGlobal.setSelectedTaskPacket({ botID: 0, startTime: 0, type: undefined });
});

test("a dive that needs review shows its marker and depth in yellow", () => {
    const style = diveStyle({ bottom_dive: true, depth_achieved: 0.6, shallow_dive: true });

    expect(iconColor(style)).toEqual(asArray(OpenLayersColors.NEEDS_REVIEW));
    expect(style.getText().getText()).toBe("0.6m");
    expect(style.getText().getFill().getColor()).toBe(OpenLayersColors.NEEDS_REVIEW);
});

test("a dive that does not need review keeps its marker and depth in white", () => {
    const style = diveStyle({ bottom_dive: true, depth_achieved: 6.6, shallow_dive: false });

    expect(iconColor(style)).toEqual(asArray(OpenLayersColors.DEFAULT));
    expect(style.getText().getFill().getColor()).toBe("white");
});

test("a selected dive that needs review shows its marker as selected", () => {
    jaiaGlobal.setSelectedTaskPacket({
        botID: 1,
        startTime: 1_000_000,
        type: MapFeatureTypes.DIVE,
    });
    const style = diveStyle({ bottom_dive: true, depth_achieved: 0.6, shallow_dive: true });

    expect(iconColor(style)).toEqual(asArray(OpenLayersColors.TARGET));
});
