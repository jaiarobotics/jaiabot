import { act, fireEvent, render, screen } from "@testing-library/react";
import { getDistance } from "ol/sphere";
import { JaiaContext } from "../../context/JaiaContext";
import {
    makeMutableState,
    resetHandlerSingletons,
} from "../../context/handlers/__tests__/handler-test-utils";
import { map } from "../../openlayers/maps/map";
import { ButtonNames } from "../../types/context-types";
import { MapFeatureTypes, MapModes } from "../../types/openlayers-types";
import HistoryButton from "../history/HistoryButton";
import Playback from "../history/Playback";
import {
    GAP_MS,
    MAX_FIXES,
    recordedDives,
    recordStatus,
    sessionTracks,
    trail,
    Tracks,
} from "../history/tracks";

const state = makeMutableState();
const location = { lat: 41, lon: -71 };
const first = { time: 1000, position: [-71, 41], depth: 0 };
const next = { time: 3000, position: [-71.002, 41], depth: 7 };
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const range = () => screen.getByLabelText("Playback time");

beforeEach(() => {
    resetHandlerSingletons();
    state.visiblePanel = ButtonNames.NONE;
    state.taskPacketFilter.reset();
    state.taskPackets.setIncludedTaskPackets([]);
    sessionTracks.clear();
});

afterEach(() => jest.useRealTimers());

test("recording keeps a bounded ordered series per bot and rejects invalid locations and repeats", () => {
    const status = { bot_id: 0, time: "1000000", location, temperature: 0 };
    recordStatus(sessionTracks, status);
    recordStatus(sessionTracks, { ...status, temperature: 17 });
    recordStatus(sessionTracks, { ...status, time: "900000" });
    recordStatus(sessionTracks, { ...status, time: "2000000", location: { lat: 91, lon: -70 } });
    recordStatus(sessionTracks, { ...status, bot_id: 1, location: undefined });
    expect(sessionTracks.size).toBe(1);
    expect(sessionTracks.get(0)).toEqual([
        expect.objectContaining({ time: 1000, temperature: 0, position: [-71, 41] }),
    ]);
    for (let i = 1; i <= MAX_FIXES; i++)
        recordStatus(sessionTracks, { ...status, time: String(1000000 + i * 1000) });
    expect(sessionTracks.get(0)).toHaveLength(MAX_FIXES);
    expect(sessionTracks.get(0)[0].time).toBe(1001);
});

test("trails clip to meters, stop at a gap and never include later positions", () => {
    const gap = { ...next, time: next.time + GAP_MS + 1, position: [-72, 41] };
    const points = [first, next, gap];
    const path = trail(points, 50, 1);
    expect(getDistance(path[0], path[1])).toBeCloseTo(50);
    expect(path.at(-1)).toEqual(next.position);
    expect(trail(points, Infinity)).toEqual([gap.position]);
    expect(trail(points, 0)).toEqual([]);
    expect(trail([], 100)).toEqual([]);
});

test("dive playback matches chart means, handles missing sensors and excludes unlocated dives", () => {
    const tracks = recordedDives([
        {
            bot_id: 1,
            start_time: "3000000",
            dive: {
                depth_achieved: 7,
                start_location: location,
                measurement: [{ mean_temperature: 0 }, { mean_temperature: 12 }],
            },
        },
        { bot_id: 2, start_time: "1000000", dive: {} },
    ]);
    expect([...tracks.keys()]).toEqual([1]);
    expect(tracks.get(1)[0]).toMatchObject({
        time: 3000,
        depth: 7,
        temperature: 6,
        salinity: undefined,
    });
});

test("tracking the live fleet during replay persists only the live map center", () => {
    jest.useFakeTimers();
    const live = map.getView();
    const center = live.getCenter();
    render(
        <Playback
            session={new Map([[1, [first]]])}
            dives={new Map()}
            preferDives={false}
            close={jest.fn()}
        />,
    );
    map.getView().setCenter([20, 20]);
    live.setCenter([1000, 2000]);
    act(() => jest.advanceTimersByTime(600));
    expect(JSON.parse(localStorage.getItem("mapSettings")).center).toEqual([1000, 2000]);
    live.setCenter(center);
    localStorage.removeItem("mapSettings");
});

test("session stays frozen while polling, restores the original map and reopens with new fixes", () => {
    sessionTracks.set(1, [first, next]);
    const live = map.getLayerGroup();
    const view = map.getView();
    const target = map.getTarget();
    render(
        <JaiaContext.Provider value={state}>
            <HistoryButton />
        </JaiaContext.Provider>,
    );
    click("History");
    expect(map.getLayerGroup()).not.toBe(live);
    expect(map.getView()).not.toBe(view);
    sessionTracks.get(1).push({ ...next, time: 5000 });
    expect(range()).toHaveAttribute("max", "3000");
    click("Back to live");
    expect(map.getLayerGroup()).toBe(live);
    expect(map.getTarget()).toBe(target);
    expect(map.getView()).toBe(view);
    click("History");
    expect(range()).toHaveAttribute("max", "5000");
});

test("playing, changing speed, stepping, and filtering use only the frozen time range", () => {
    jest.useFakeTimers();
    const session: Tracks = new Map([
        [0, [first, next]],
        [1, [{ ...next, time: 2000 }]],
    ]);
    render(<Playback session={session} dives={new Map()} preferDives={false} close={jest.fn()} />);
    expect(range()).toHaveValue("3000");
    click("Previous sample time");
    expect(range()).toHaveValue("2000");
    fireEvent.keyDown(range(), { key: "ArrowLeft" });
    expect(range()).toHaveValue("1000");
    expect(screen.getByText("Bot 0 · 0.0 m")).toBeVisible();
    expect(screen.queryByText(/Bot 1 ·/)).toBeNull();
    fireEvent.change(screen.getByLabelText("Playback speed"), { target: { value: "5" } });
    click("Play history");
    act(() => jest.advanceTimersByTime(100));
    click("Pause history");
    expect(range()).toHaveValue("1500");
    click("Next sample time");
    expect(range()).toHaveValue("2000");
    click("Play history");
    act(() => jest.advanceTimersByTime(500));
    expect(range()).toHaveValue("3000");
    expect(screen.getByLabelText("Play history")).toBeEnabled();
    fireEvent.change(screen.getByLabelText("History for bot"), { target: { value: "1" } });
    expect(range()).toBeDisabled();
    expect(screen.getByLabelText("Play history")).toBeDisabled();
});

test("data opens at the selected dive and honors the active packet filter", () => {
    state.visiblePanel = ButtonNames.TASK_PACKET_PANEL;
    state.jaiaGlobal.setSelectedTaskPacket({
        botID: 1,
        startTime: 1000000,
        type: MapFeatureTypes.DIVE,
    });
    state.taskPacketFilter.setBotID(1);
    state.taskPackets.setIncludedTaskPackets(
        [1, 2, 3].map((i) => ({
            bot_id: i === 3 ? 2 : 1,
            start_time: String(i * 1000000),
            dive: { start_location: location },
        })),
    );
    sessionTracks.set(1, [first, next]);
    render(
        <JaiaContext.Provider value={state}>
            <HistoryButton />
        </JaiaContext.Provider>,
    );
    click("History");
    expect(screen.getByLabelText("History source")).toHaveValue("dives");
    expect(range()).toHaveValue("1000");
    expect(range()).toHaveAttribute("max", "2000");
    fireEvent.change(screen.getByLabelText("History source"), { target: { value: "session" } });
    expect(range()).toHaveAttribute("max", "3000");
});

test("empty history stays read-only and active map editing blocks entry", () => {
    const view = () => (
        <JaiaContext.Provider value={{ ...state }}>
            <HistoryButton />
        </JaiaContext.Provider>
    );
    const { rerender } = render(view());
    click("History");
    expect(screen.getByText(/No recorded positions/)).toBeVisible();
    click("Back to live");
    state.jaiaGlobal.setMapMode(MapModes.SURVEY_PLANNING);
    rerender(view());
    expect(screen.getByText("History")).toBeDisabled();
});
