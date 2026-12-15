import { Draw } from "ol/interaction";
import { handleMapModeChange, map } from "../map";
import { jaiaGlobal } from "../../../data/jaia_global/jaia-global";
import { MapModes } from "../../../types/openlayers-types";

const drawInteractions = () =>
    map
        .getInteractions()
        .getArray()
        .filter((interaction) => interaction instanceof Draw);

describe("measure mode", () => {
    afterEach(() => handleMapModeChange(MapModes.DEFAULT));

    test("adds one Draw interaction and removes it on leaving", () => {
        handleMapModeChange(MapModes.MEASURE);
        expect(drawInteractions()).toHaveLength(1);

        handleMapModeChange(MapModes.DEFAULT);
        expect(drawInteractions()).toHaveLength(0);
        expect(jaiaGlobal.getMapMode()).toBe(MapModes.DEFAULT);
    });

    test("entered twice in a row still leaves no Draw interaction behind", () => {
        handleMapModeChange(MapModes.MEASURE);
        handleMapModeChange(MapModes.MEASURE);
        expect(drawInteractions()).toHaveLength(1);

        handleMapModeChange(MapModes.DEFAULT);
        expect(drawInteractions()).toHaveLength(0);
    });
});
