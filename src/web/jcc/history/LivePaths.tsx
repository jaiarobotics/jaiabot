import { useContext, useEffect, useState } from "react";
import { JaiaContext } from "../../context/JaiaContext";
import { map } from "../../openlayers/maps/map";
import { botLayer } from "../../openlayers/layers/vector/bot-layer";
import { newTrackLayer, pathFeature } from "./track-layer";
import { sessionTracks } from "./tracks";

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
