import { getDistance } from "ol/sphere";
import { GAP_MS, MAX_FIXES, recordStatus, trail, Tracks } from "../bot-paths";

const location = { lat: 41, lon: -71 };

test("recording keeps a bounded ordered series per bot and rejects invalid locations and repeats", () => {
    const sessionTracks: Tracks = new Map();
    const status = { bot_id: 0, time: "1000000", location, temperature: 0 };
    recordStatus(sessionTracks, status);
    recordStatus(sessionTracks, { ...status, temperature: 17 });
    recordStatus(sessionTracks, { ...status, time: "900000" });
    recordStatus(sessionTracks, { ...status, time: "2000000", location: { lat: 91, lon: -70 } });
    recordStatus(sessionTracks, { ...status, bot_id: 1, location: undefined });
    expect(sessionTracks.size).toBe(1);
    expect(sessionTracks.get(0)).toEqual([{ time: 1000, position: [-71, 41] }]);
    for (let i = 1; i <= MAX_FIXES; i++)
        recordStatus(sessionTracks, { ...status, time: String(1000000 + i * 1000) });
    expect(sessionTracks.get(0)).toHaveLength(MAX_FIXES);
    expect(sessionTracks.get(0)[0].time).toBe(1001);
});

test("a gap starts a fresh trail for only the affected bot", () => {
    const tracks: Tracks = new Map();
    const fix = { bot_id: 1, location, time: "1000000" };
    recordStatus(tracks, fix);
    recordStatus(tracks, { ...fix, bot_id: 2 });
    recordStatus(tracks, { ...fix, time: String((1000 + GAP_MS) * 1000) });
    expect(tracks.get(1)).toHaveLength(2);
    recordStatus(tracks, { ...fix, time: String((1001 + 2 * GAP_MS) * 1000) });
    expect(tracks.get(1)).toEqual([{ time: 1001 + 2 * GAP_MS, position: [-71, 41] }]);
    expect(tracks.get(2)[0].time).toBe(1000);
});

test("paths clip to meters and skip stationary reports", () => {
    const first = { time: 1000, position: [-71, 41] };
    const last = { time: 3000, position: [-71.002, 41] };
    const points = [first, { ...first, time: 2000 }, last];
    const path = trail(points, 50);
    expect(getDistance(path[0], path[1])).toBeCloseTo(50);
    expect(path.at(-1)).toEqual(last.position);
    expect(trail(points, Infinity)).toEqual([first.position, last.position]);
    expect(trail(points, 0)).toEqual([]);
    expect(trail([], 100)).toEqual([]);
});
