import { Feature } from "ol";
import { LineString } from "ol/geom";
import { DrawEvent } from "ol/interaction/Draw";
import { fromLonLat } from "ol/proj";

import { gridLayer } from "../vector/grid-layer";

describe("GridLayer draw interaction", () => {
    afterEach(() => gridLayer.reset());

    test("sets the center line from where the drag starts to where it is now", () => {
        const start = { lat: 41.66, lon: -71.27 };
        const end = { lat: 41.661, lon: -71.269 };
        const drag = new Feature(new LineString([fromLonLat([start.lon, start.lat])]));

        gridLayer.createDrawInteraction().dispatchEvent(new DrawEvent("drawstart", drag));
        drag.getGeometry().appendCoordinate(fromLonLat([end.lon, end.lat]));

        const [lineStart, lineEnd] = gridLayer.getCenterLine().geometry.coordinates;
        expect(lineStart[0]).toBeCloseTo(start.lon, 9);
        expect(lineStart[1]).toBeCloseTo(start.lat, 9);
        expect(lineEnd[0]).toBeCloseTo(end.lon, 9);
        expect(lineEnd[1]).toBeCloseTo(end.lat, 9);
    });
});
