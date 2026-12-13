import { useLayoutEffect, useRef, useState, useMemo } from "react";
import { View } from "ol";
import LayerGroup from "ol/layer/Group";
import TileLayer from "ol/layer/Tile";
import { createEmpty, extendCoordinate } from "ol/extent";
import { fromLonLat } from "ol/proj";
import { map } from "../../openlayers/maps/map";
import { newTrackLayer, recordedFeatures } from "./track-layer";
import { Tracks } from "./tracks";

export const metrics = {
    depth: { label: "Depth", unit: "m" },
    temperature: { label: "Temperature", unit: "°C" },
    salinity: { label: "Salinity", unit: "PSS" },
};

const clock = new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
});

interface Props {
    tracks: Tracks;
    dives: boolean;
    metric: keyof typeof metrics;
    time: number;
}

export default function ReplayMap({ tracks, dives, metric, time }: Props) {
    const target = useRef<HTMLDivElement>(null);
    const [layer] = useState(newTrackLayer);
    const compact = tracks.size > 1;
    const positions = useMemo(
        () =>
            [...tracks].flatMap(([id, points]) => {
                const end = points.findLastIndex((p) => p.time <= time);
                if (end < 0) return [];
                const fix = points[end];
                const value = fix[metric];
                const reading = Number.isFinite(value)
                    ? `${value.toFixed(1)} ${metrics[metric].unit}`
                    : "—";
                return [{ id, points, end, reading, stamp: clock.format(fix.time) }];
            }),
        [tracks, time, metric],
    );

    useLayoutEffect(() => {
        const liveLayers = map.getLayerGroup();
        const liveView = map.getView();
        const liveTarget = map.getTarget();
        const tiles = map
            .getLayers()
            .getArray()
            .filter((l) => l instanceof TileLayer);
        const group = new LayerGroup({ layers: [...tiles, layer] });
        map.setLayerGroup(group);
        map.setView(new View({ projection: liveView.getProjection(), maxZoom: 24 }));
        map.setTarget(target.current);
        return () => {
            map.setLayerGroup(liveLayers);
            map.setView(liveView);
            map.setTarget(liveTarget);
            group.getLayers().clear();
        };
    }, [layer]);

    useLayoutEffect(() => {
        const extent = createEmpty();
        for (const points of tracks.values()) {
            for (const point of points) extendCoordinate(extent, fromLonLat(point.position));
        }
        const view = map.getView();
        function fit() {
            const size = map.getSize();
            if (!size?.[0] || !size[1] || map.getView() !== view) return;
            view.fit(extent, {
                size,
                padding: compact ? [28, 68, 52, 24] : [62, 78, 48, 78],
                maxZoom: 17,
            });
        }
        fit();
        map.on("change:size", fit);
        return () => map.un("change:size", fit);
    }, [tracks, compact]);

    useLayoutEffect(() => {
        const source = layer.getSource();
        source.clear(true);
        for (const { id, points, end, reading, stamp } of positions) {
            source.addFeatures(
                recordedFeatures(
                    id,
                    points,
                    end,
                    dives,
                    compact ? undefined : `${reading}\n${stamp}`,
                ),
            );
        }
    }, [layer, positions, dives, compact]);
    return (
        <>
            <div className="history-readings" hidden={!compact}>
                {positions.map(({ id, reading, stamp }) => (
                    <span key={id}>
                        <strong>
                            Bot {id} · {reading}
                        </strong>
                        {stamp}
                    </span>
                ))}
            </div>
            <div ref={target} className="history-map" aria-label="Recorded positions" />
        </>
    );
}
