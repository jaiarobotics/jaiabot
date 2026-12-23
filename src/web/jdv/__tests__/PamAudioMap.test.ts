import Map from "ol/Map";
import View from "ol/View";
import Overlay from "ol/Overlay";
import { LineString, Point } from "ol/geom";

import {
    closePamAudioPopups,
    createPamAudioFeatures,
    pamAudioBandAt,
    pamAudioBandShape,
    pamAudioBands,
    pamAudioPlayheadShape,
    pamAudioPopup,
    recordingTimeRange,
    recordingTrack,
    stopPamAudioOnClose,
} from "../client/src/ui/PamAudioMap";
import {
    getPamAudioPlayhead,
    onPamAudioPlayhead,
    setPamAudioPlayhead,
} from "../client/src/ui/PamAudioPlayhead";
import { pamAudioDownloadURL } from "../client/src/ui/PamAudioSelector";

const START = Date.parse("2026-12-15T18:48:26.000Z") * 1000;

const RECORDING = {
    path: "bot2/bot2_fleet1_20261215T184826Z.wav",
    bot_id: 2,
    start_time: "2026-12-15T18:48:26.000Z",
    duration: 20,
    size: 1250044,
    mission_name: "Survey <A>",
};

// [utime, lat, lon] each 10 s, from 10 s before the recording to 30 s after it starts
const LATS = [41.66, 41.661, 41.662, 41.663, 41.664];
const TRACK = [-10, 0, 10, 20, 30].map((s, i) => [START + s * 1e6, LATS[i], -71.27]);

function makeMap() {
    return new Map({ view: new View({ center: [0, 0], zoom: 2 }) });
}

describe("PAM audio on the JDV map", () => {
    test("a recording covers its start plus its length", () => {
        expect(recordingTimeRange(RECORDING)).toEqual([START, START + 20e6]);
        expect(recordingTimeRange({ ...RECORDING, start_time: undefined })).toBeNull();
    });

    test("takes the track points made while recording", () => {
        expect(recordingTrack(TRACK, RECORDING)).toEqual([
            [-71.27, 41.661],
            [-71.27, 41.662],
            [-71.27, 41.663],
        ]);
    });

    test("draws the recording's track and a marker where it starts", () => {
        const { lines, markers } = createPamAudioFeatures(makeMap(), [RECORDING], { "2": TRACK }, [
            0,
            Number.MAX_SAFE_INTEGER,
        ]);

        expect(lines).toHaveLength(1);
        expect(lines[0].getGeometry()).toBeInstanceOf(LineString);
        expect(markers).toHaveLength(1);
        expect(markers[0].getGeometry()).toBeInstanceOf(Point);
        expect(markers[0].get("onclick")).toBeDefined();
    });

    test("leaves out recordings of other bots, other times or outside the time range", () => {
        const map = makeMap();
        const all = [0, Number.MAX_SAFE_INTEGER];

        const none: ReturnType<typeof createPamAudioFeatures> = { lines: [], markers: [] };
        expect(createPamAudioFeatures(map, [RECORDING], { "3": TRACK }, all)).toEqual(none);
        expect(
            createPamAudioFeatures(
                map,
                [{ ...RECORDING, start_time: "2026-12-16T00:00:00.000Z" }],
                { "2": TRACK },
                all,
            ),
        ).toEqual(none);
        expect(createPamAudioFeatures(map, [RECORDING], { "2": TRACK }, [0, START - 1])).toEqual(
            none,
        );
    });

    test("popup plays and downloads the recording, and shows the mission as text", () => {
        const popup = pamAudioPopup(RECORDING);

        const audio = popup.querySelector("audio");
        const link = popup.querySelector("a");
        expect(audio?.getAttribute("src")).toBe(pamAudioDownloadURL([RECORDING.path]));
        expect(link?.getAttribute("href")).toBe(pamAudioDownloadURL([RECORDING.path]));
        expect(link?.parentElement?.classList).toContain("pam-audio-popup-actions");
        expect(popup.textContent).toContain("Mission: Survey <A>");
        expect(link?.textContent).toBe("Download");
        expect(popup.querySelector("button")).toBeNull();
    });

    test("a marker's popup closes when clicked, but not when its player or link is", () => {
        const map = makeMap();
        const { markers } = createPamAudioFeatures(map, [RECORDING], { "2": TRACK }, [
            0,
            Number.MAX_SAFE_INTEGER,
        ]);
        // An unrendered map has no pixels
        map.getPixelFromCoordinate = () => [0, 0];
        map.getCoordinateFromPixel = () => [0, 0];
        markers[0].get("onclick")({ coordinate: [0, 0] });
        const popup = map.getOverlays().item(0).getElement();

        popup.querySelector("audio")?.click();
        popup
            .querySelector("a")
            ?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
        expect(map.getOverlays().getLength()).toBe(1);

        popup.click();
        expect(map.getOverlays().getLength()).toBe(0);
    });

    test("closes only PAM audio popups", () => {
        const map = makeMap();
        const other = document.createElement("div");
        const pam = pamAudioPopup(RECORDING);
        map.addOverlay(new Overlay({ element: other }));
        map.addOverlay(new Overlay({ element: pam }));

        closePamAudioPopups(map);
        expect(
            map
                .getOverlays()
                .getArray()
                .map((o) => o.getElement()),
        ).toEqual([other]);
    });

    test("shades each recording's time across the plots", () => {
        const bands = pamAudioBands([RECORDING], { "2": TRACK });
        expect(bands).toEqual([{ recording: RECORDING, range: [START, START + 20e6] }]);

        const shape = pamAudioBandShape(bands[0]) as any;
        expect(shape.x0).toEqual(new Date(START / 1e3));
        expect(shape.x1).toEqual(new Date(START / 1e3 + 20e3));
        expect(shape).toMatchObject({ xref: "x", yref: "paper", y0: 0, y1: 1, layer: "below" });
    });

    test("clips a band to the log and skips recordings outside it or for other bots", () => {
        const late = { ...RECORDING, start_time: "2026-12-15T18:48:46.000Z" };
        expect(pamAudioBands([late], { "2": TRACK })[0].range).toEqual([
            START + 20e6,
            START + 30e6,
        ]);

        const after = { ...RECORDING, start_time: "2026-12-15T18:49:26.000Z" };
        expect(pamAudioBands([after], { "2": TRACK })).toEqual([]);
        expect(pamAudioBands([RECORDING], { "1": TRACK })).toEqual([]);
    });

    test("finds the band covering a clicked time", () => {
        const bands = pamAudioBands([RECORDING], { "2": TRACK });
        expect(pamAudioBandAt(bands, START + 10e6)?.recording).toBe(RECORDING);
        expect(pamAudioBandAt(bands, START + 20e6)?.recording).toBe(RECORDING);
        expect(pamAudioBandAt(bands, START + 21e6)).toBeUndefined();
    });

    test("marks the playing moment with a line across the plots", () => {
        expect(pamAudioPlayheadShape(START)).toMatchObject({
            type: "line",
            x0: new Date(START / 1e3),
            x1: new Date(START / 1e3),
            yref: "paper",
        });
    });

    describe("playhead from the map popup", () => {
        afterEach(() => {
            jest.useRealTimers();
            setPamAudioPlayhead(null);
        });

        test("follows the player while it plays and stays where it pauses", () => {
            jest.useFakeTimers();
            const audio = pamAudioPopup(RECORDING).querySelector("audio")!;

            audio.dispatchEvent(new Event("playing"));
            expect(getPamAudioPlayhead()).toBe(START);

            audio.currentTime = 3;
            jest.advanceTimersByTime(100);
            expect(getPamAudioPlayhead()).toBe(START + 3e6);

            audio.currentTime = 4;
            audio.dispatchEvent(new Event("pause"));
            audio.currentTime = 9;
            jest.advanceTimersByTime(1000);
            expect(getPamAudioPlayhead()).toBe(START + 4e6);

            audio.dispatchEvent(new Event("seeked"));
            expect(getPamAudioPlayhead()).toBe(START + 9e6);
        });

        test("closing the popup stops the player and clears the playhead", () => {
            const map = makeMap();
            stopPamAudioOnClose(map);
            const popup = pamAudioPopup(RECORDING);
            const audio = popup.querySelector("audio")!;
            audio.pause = jest.fn(() => {
                audio.dispatchEvent(new Event("pause"));
            });
            const heard = jest.fn();
            const stopListening = onPamAudioPlayhead(heard);
            map.addOverlay(new Overlay({ element: popup }));

            audio.currentTime = 5;
            audio.dispatchEvent(new Event("playing"));
            closePamAudioPopups(map);
            stopListening();

            expect(audio.pause).toHaveBeenCalled();
            expect(getPamAudioPlayhead()).toBeNull();
            expect(heard).toHaveBeenLastCalledWith(null);
        });

        test("another popup leaving the map leaves the playhead alone", () => {
            const map = makeMap();
            stopPamAudioOnClose(map);
            const other = new Overlay({ element: document.createElement("div") });
            map.addOverlay(other);
            setPamAudioPlayhead(START);

            map.removeOverlay(other);

            expect(getPamAudioPlayhead()).toBe(START);
        });

        test("plays again once a closed popup is reopened", () => {
            const map = makeMap();
            stopPamAudioOnClose(map);
            const popup = pamAudioPopup(RECORDING);
            const audio = popup.querySelector("audio")!;
            audio.pause = jest.fn();
            const overlay = new Overlay({ element: popup });
            map.addOverlay(overlay);
            map.removeOverlay(overlay);

            map.addOverlay(overlay);
            audio.currentTime = 2;
            audio.dispatchEvent(new Event("playing"));

            expect(getPamAudioPlayhead()).toBe(START + 2e6);
        });
    });
});
