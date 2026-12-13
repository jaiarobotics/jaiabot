import { KeyboardEvent, memo, useContext } from "react";
import { TaskPacket } from "@proto/jaiabot/messages/jaia_dccl";
import { fromLonLat } from "ol/proj";
import { JaiaDispatchContext } from "../context/JaiaContext";
import { JaiaActions } from "../context/jaia-actions";
import { map } from "../openlayers/maps/map";
import { MapFeatureTypes } from "../types/openlayers-types";
import { formatUtime } from "../components/SettingsPanel/TaskPacketFilter/task-packet-filter-helpers";

const metrics = [
    ["depth", "Depth achieved", "m"],
    ["temperature", "Mean temperature", "°C"],
    ["salinity", "Mean salinity", "PSS"],
] as const;

function mean(values: number[]) {
    const valid = values.filter(Number.isFinite);
    return valid.length ? valid.reduce((sum, value) => sum + value, 0) / valid.length : undefined;
}

export function diveSamples(packets: TaskPacket[]) {
    return packets
        .filter((p) => p.dive && Number.isFinite(Number(p.start_time)))
        .map((packet) => {
            const readings = packet.dive.measurement ?? [];
            return {
                packet,
                time: Number(packet.start_time),
                depth: packet.dive.depth_achieved,
                temperature: mean(readings.map((m) => m.mean_temperature)),
                salinity: mean(readings.map((m) => m.mean_salinity)),
            };
        })
        .sort((a, b) => a.time - b.time);
}

type Samples = ReturnType<typeof diveSamples>;

function percent(value: number, min: number, max: number) {
    return min === max ? "50%" : `${(100 * (value - min)) / (max - min)}%`;
}

function stepPoint(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const button = event.currentTarget;
    const next =
        event.key === "ArrowRight" ? button.nextElementSibling : button.previousElementSibling;
    if (next instanceof HTMLButtonElement) {
        next.focus();
        next.click();
    }
}

export default memo(function DiveCharts({
    samples,
    selected,
}: {
    samples: Samples;
    selected?: TaskPacket;
}) {
    const dispatch = useContext(JaiaDispatchContext);
    if (!samples.length)
        return <p>No dives in this selection. Try another bot, mission or time range.</p>;
    const first = samples[0].time;
    const last = samples.at(-1).time;
    const current = samples.find((s) => s.packet === selected);

    function select(packet: TaskPacket) {
        const location = packet.dive.start_location;
        if (location) map.getView().setCenter(fromLonLat([location.lon, location.lat]));
        dispatch({
            type: JaiaActions.CLICKED_TASK_PACKET,
            clickedTaskPacket: {
                botID: packet.bot_id,
                startTime: Number(packet.start_time),
                type: MapFeatureTypes.DIVE,
            },
        });
    }

    return (
        <div className="dive-charts">
            {metrics.map(([key, label, unit]) => {
                const points = samples.filter((s) => Number.isFinite(s[key]));
                const min = points.reduce((v, s) => Math.min(v, s[key]), Infinity);
                const max = points.reduce((v, s) => Math.max(v, s[key]), -Infinity);
                const focusPoint = points.includes(current) ? current : points[0];
                return (
                    <figure key={key} className={key}>
                        <figcaption>
                            {label} ({unit})
                            <strong>
                                {current &&
                                    (Number.isFinite(current[key]) ? current[key].toFixed(2) : "—")}
                            </strong>
                        </figcaption>
                        {!points.length ? (
                            <p>No readings</p>
                        ) : (
                            <>
                                <div className="dive-plot">
                                    <span>{max.toFixed(2)}</span>
                                    {max !== min && <span>{min.toFixed(2)}</span>}
                                    {current && (
                                        <i style={{ left: percent(current.time, first, last) }} />
                                    )}
                                    {points.map((sample) => {
                                        const { packet, time } = sample;
                                        const title = `Bot ${packet.bot_id} · ${formatUtime(time)} · ${label} ${sample[key].toFixed(2)} ${unit}`;
                                        return (
                                            <button
                                                key={`${packet.bot_id}/${time}`}
                                                title={title}
                                                aria-label={title}
                                                aria-pressed={sample === current}
                                                tabIndex={sample === focusPoint ? 0 : -1}
                                                style={{
                                                    left: percent(time, first, last),
                                                    bottom: percent(sample[key], min, max),
                                                }}
                                                onClick={() => select(packet)}
                                                onKeyDown={stepPoint}
                                            />
                                        );
                                    })}
                                </div>
                                <div className="time-axis">
                                    <span>{formatUtime(first)}</span>
                                    {first !== last && <span>{formatUtime(last)}</span>}
                                </div>
                            </>
                        )}
                    </figure>
                );
            })}
        </div>
    );
});
