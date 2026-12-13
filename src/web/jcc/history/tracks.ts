import { BotStatus, TaskPacket } from "@proto/jaiabot/messages/jaia_dccl";
import { GeographicCoordinate } from "@proto/jaiabot/messages/geographic_coordinate";
import { getDistance } from "ol/sphere";
import { diveSamples } from "../../data/task_packets/dive-samples";
import { NO_COMMS_STATUS_AGE } from "../../utils/constants";

export const MAX_FIXES = 3600;
export const GAP_MS = NO_COMMS_STATUS_AGE * 1000;

export interface Fix {
    time: number;
    position: number[];
    temperature?: number;
    depth?: number;
    salinity?: number;
}

export type Tracks = Map<number, Fix[]>;
export const sessionTracks: Tracks = new Map();

function addFix(
    tracks: Tracks,
    id: number,
    location: GeographicCoordinate,
    time: number,
    readings: Pick<Fix, "depth" | "temperature" | "salinity">,
) {
    if (id == null || !Number.isFinite(time) || time <= 0 || !location) return;
    const { lat, lon } = location;
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180)
        return;
    const points = tracks.get(id) ?? [];
    if (points.length && points.at(-1).time >= time) return;
    points.push({ ...readings, time, position: [lon, lat] });
    tracks.set(id, points);
}

export function recordStatus(tracks: Tracks, status: BotStatus) {
    const { bot_id, location, time, temperature, salinity, depth } = status;
    addFix(tracks, bot_id, location, Math.floor(Number(time) / 1000), {
        temperature,
        salinity,
        depth,
    });
    const points = tracks.get(bot_id);
    if (points?.length > MAX_FIXES) points.shift();
}

export function recordedDives(packets: TaskPacket[]) {
    const tracks: Tracks = new Map();
    for (const { packet, time, depth, temperature, salinity } of diveSamples(packets)) {
        addFix(tracks, packet.bot_id, packet.dive.start_location, Math.floor(time / 1000), {
            depth,
            temperature,
            salinity,
        });
    }
    return tracks;
}

export function trail(points: Fix[], meters: number, end = points.length - 1) {
    if (!points[end] || meters <= 0) return [];
    const path = [points[end].position];
    for (let i = end; i > 0 && meters > 0; --i) {
        const newer = points[i],
            older = points[i - 1];
        if (newer.time - older.time > GAP_MS) break;
        const distance = getDistance(newer.position, older.position);
        if (!distance) continue;
        if (distance > meters) {
            path.push(
                newer.position.map(
                    (coord, j) => coord + ((older.position[j] - coord) * meters) / distance,
                ),
            );
            break;
        }
        path.push(older.position);
        meters -= distance;
    }
    return path.reverse();
}
