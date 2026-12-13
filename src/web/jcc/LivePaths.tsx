import { useContext, useEffect, useState } from "react";
import { JaiaContext } from "../context/JaiaContext";
import { map } from "../openlayers/maps/map";
import { botLayer } from "../openlayers/layers/vector/bot-layer";
import { Feature } from "ol";
import { LineString } from "ol/geom";
import VectorLayer from "ol/layer/Vector";
import VectorSource from "ol/source/Vector";
import { fromLonLat } from "ol/proj";
import { Stroke, Style } from "ol/style";
import { getBotPathColor } from "../shared/BotPathColors";
import { Fix, trail, sessionTracks } from "./bot-paths";

function newTrackLayer() {
    return new VectorLayer({ source: new VectorSource({ wrapX: false }), zIndex: 2 });
}

function pathFeature(id: number, points: Fix[], meters: number) {
    const path = trail(points, meters);
    if (path.length < 2) return;
    const feature = new Feature(new LineString(path.map((p) => fromLonLat(p))));
    feature.setStyle([
        new Style({ stroke: new Stroke({ color: "rgba(255,255,255,0.85)", width: 5 }) }),
        new Style({ stroke: new Stroke({ color: getBotPathColor(id) ?? "#007c91", width: 3 }) }),
    ]);
    return feature;
}

export default function LivePaths({ meters }: { meters: number }): null {
    const context = useContext(JaiaContext);
    const [layer] = useState(newTrackLayer);
    useEffect(() => {
        const bots = botLayer.getVectorLayer();
        const visibility = () => layer.setVisible(bots.getVisible());
        visibility();
        bots.on("change:visible", visibility);
        map.addLayer(layer);
        return () => {
            bots.un("change:visible", visibility);
            map.removeLayer(layer);
        };
    }, [layer]);
    useEffect(() => {
        const source = layer.getSource();
        source.clear(true);
        if (!meters) return;
        for (const [id, points] of sessionTracks) {
            const path = pathFeature(id, points, meters);
            if (path) source.addFeature(path);
        }
    }, [context?.previousTick, meters, layer]);
    return null;
}
