import { Feature } from "ol";
import { LineString, Point, MultiPoint } from "ol/geom";
import VectorLayer from "ol/layer/Vector";
import VectorSource from "ol/source/Vector";
import { fromLonLat } from "ol/proj";
import { Circle, Fill, Stroke, Style, Text } from "ol/style";
import { getBotPathColor } from "../../shared/BotPathColors";
import { Fix, trail } from "./tracks";

export function newTrackLayer() {
    return new VectorLayer({ source: new VectorSource({ wrapX: false }), zIndex: 2 });
}

export function pathFeature(id: number, points: Fix[], meters: number, end = points.length - 1) {
    const path = trail(points, meters, end);
    if (path.length < 2) return;
    const feature = new Feature(new LineString(path.map((p) => fromLonLat(p))));
    feature.setStyle([
        new Style({ stroke: new Stroke({ color: "rgba(255,255,255,0.85)", width: 5 }) }),
        new Style({ stroke: new Stroke({ color: getBotPathColor(id) ?? "#007c91", width: 3 }) }),
    ]);
    return feature;
}

const ink = new Fill({ color: "#102431" });
const gold = new Fill({ color: "#ffbf48" });
const sampleStyle = new Style({
    image: new Circle({ radius: 4, fill: ink, stroke: new Stroke({ color: "#fff", width: 1.5 }) }),
});

export function recordedFeatures(
    id: number,
    points: Fix[],
    end: number,
    dives: boolean,
    label?: string,
) {
    const features: Feature[] = [];
    if (dives) {
        const dots = new Feature(
            new MultiPoint(points.slice(0, end + 1).map((p) => fromLonLat(p.position))),
        );
        dots.setStyle(sampleStyle);
        features.push(dots);
    } else {
        const path = pathFeature(id, points, Infinity, end);
        if (path) features.push(path);
    }
    const marker = new Feature(new Point(fromLonLat(points[end].position)));
    marker.setStyle(
        new Style({
            zIndex: 10,
            image: new Circle({
                radius: label ? 8 : 14,
                fill: gold,
                stroke: new Stroke({ color: "#102431", width: 3 }),
            }),
            text: label
                ? new Text({
                      text: `Bot ${id} · ${label}`,
                      font: "bold 13px sans-serif",
                      offsetY: -32,
                      padding: [4, 6, 4, 6],
                      backgroundFill: ink,
                      fill: new Fill({ color: "white" }),
                  })
                : new Text({ text: String(id), font: "bold 13px sans-serif", fill: ink }),
        }),
    );
    features.push(marker);
    return features;
}
