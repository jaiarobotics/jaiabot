import { BotStatus } from "@proto/jaiabot/messages/jaia_dccl";
import { getDistance } from "ol/sphere";

import { NO_COMMS_STATUS_AGE } from "../utils/constants";

export const MAX_FIXES = 3600;
export const GAP_MS = NO_COMMS_STATUS_AGE * 1000;

export interface Fix {
    time: number;
    position: number[];
}

export type Tracks = Map<number, Fix[]>;
export const sessionTracks: Tracks = new Map();

export function recordStatus(tracks: Tracks, status: BotStatus) {
    const { bot_id, location } = status;
    const time = Math.floor(Number(status.time) / 1000);
    if (bot_id == null || !Number.isFinite(time) || time <= 0 || !location) return;
    const { lat, lon } = location;
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180)
        return;
    const points = tracks.get(bot_id) ?? [];
    const last = points.at(-1);
    if (last && last.time >= time) return;
    if (last && time - last.time > GAP_MS) points.length = 0;
    points.push({ time, position: [lon, lat] });
    if (points.length > MAX_FIXES) points.shift();
    tracks.set(bot_id, points);
}

export function trail(points: Fix[], meters: number) {
    if (!points.length || meters <= 0) return [];
    const path = [points.at(-1).position];
    for (let i = points.length - 1; i > 0 && meters > 0; --i) {
        const newer = points[i],
            older = points[i - 1];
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
