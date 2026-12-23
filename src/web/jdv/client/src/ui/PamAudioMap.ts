import Map from "ol/Map";
import Overlay from "ol/Overlay";
import Feature from "ol/Feature";
import { LineString, Point } from "ol/geom";
import { fromLonLat } from "ol/proj";
import { Icon, Stroke, Style } from "ol/style";

import * as Popup from "../shared/Popup";
import { PamAudioRecording, pamAudioDownloadURL } from "./PamAudioSelector";
import { PLAYHEAD_UPDATE_MS, setPamAudioPlayhead } from "./PamAudioPlayhead";

const pamAudioIcon = require("../shared/pamAudio.svg") as string;

export const PAM_AUDIO_COLOR = "#6a1b9a";

const trackStyle = new Style({
    stroke: new Stroke({ color: PAM_AUDIO_COLOR, width: 7 }),
});

const markerStyle = new Style({
    image: new Icon({ src: pamAudioIcon, anchor: [0.5, 0.5] }),
});

/**
 * The microseconds a recording covers
 *
 * @param {PamAudioRecording} recording A recording on the hub
 * @returns {number[] | null} Start and end, or null without a start time
 */
export function recordingTimeRange(recording: PamAudioRecording): number[] | null {
    if (!recording.start_time) {
        return null;
    }
    const start = Date.parse(recording.start_time) * 1000;
    return [start, start + (recording.duration ?? 0) * 1e6];
}

/**
 * The points of a bot's track, [utime, lat, lon, ...], while a recording was made
 *
 * @param {number[][]} track The bot's track from the log
 * @param {PamAudioRecording} recording A recording on the hub
 * @returns {number[][]} [lon, lat] of each point
 */
export function recordingTrack(track: number[][], recording: PamAudioRecording): number[][] {
    const range = recordingTimeRange(recording);
    if (range === null) {
        return [];
    }
    return track
        .filter((pt) => pt[0] >= range[0] && pt[0] <= range[1] && pt[1] != null && pt[2] != null)
        .map((pt) => [pt[2], pt[1]]);
}

export function formatLength(seconds?: number) {
    const total = Math.round(seconds ?? 0);
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function line(parent: HTMLElement, text: string) {
    const p = document.createElement("p");
    p.textContent = text;
    parent.appendChild(p);
}

export interface PamAudioBand {
    recording: PamAudioRecording;
    range: number[];
}

/**
 * The times recordings were made, clipped to each bot's track in the log
 *
 * @param {PamAudioRecording[]} recordings Recordings on the hub
 * @param {{ [botId: string]: number[][] }} tracks Each bot's track, [utime, lat, lon, ...]
 * @returns {PamAudioBand[]} Each recording made during the log, with its [start, end] in microseconds
 */
export function pamAudioBands(
    recordings: PamAudioRecording[],
    tracks: { [botId: string]: number[][] },
): PamAudioBand[] {
    const bands: PamAudioBand[] = [];
    for (const recording of recordings) {
        const track = tracks[String(recording.bot_id)];
        const range = recordingTimeRange(recording);
        if (!track?.length || range === null) {
            continue;
        }
        const start = Math.max(range[0], track[0][0]);
        const end = Math.min(range[1], track[track.length - 1][0]);
        if (start <= end) {
            bands.push({ recording, range: [start, end] });
        }
    }
    return bands;
}

/**
 * A Plotly shape shading a band across the height of the plots
 *
 * @param {PamAudioBand} band A recording's band
 * @returns {object} The shape
 */
export function pamAudioBandShape(band: PamAudioBand): object {
    return {
        type: "rect",
        xref: "x",
        yref: "paper",
        x0: new Date(band.range[0] / 1e3),
        x1: new Date(band.range[1] / 1e3),
        y0: 0,
        y1: 1,
        fillcolor: PAM_AUDIO_COLOR,
        opacity: 0.15,
        line: { width: 0 },
        layer: "below",
    };
}

/**
 * A Plotly line across the plots marking where a recording is playing
 *
 * @param {number} t Time in microseconds
 * @returns {object} The shape
 */
export function pamAudioPlayheadShape(t: number): object {
    const x = new Date(t / 1e3);
    return {
        type: "line",
        xref: "x",
        yref: "paper",
        x0: x,
        x1: x,
        y0: 0,
        y1: 1,
        line: { color: PAM_AUDIO_COLOR, width: 2 },
    };
}

/**
 * The band covering a time
 *
 * @param {PamAudioBand[]} bands The bands
 * @param {number} t Time in microseconds
 * @returns {PamAudioBand | undefined} The band, if any
 */
export function pamAudioBandAt(bands: PamAudioBand[], t: number): PamAudioBand | undefined {
    return bands.find((band) => t >= band.range[0] && t <= band.range[1]);
}

/**
 * A popup to play or download a recording
 *
 * @param {PamAudioRecording} recording A recording on the hub
 * @returns {HTMLDivElement} The popup
 */
export function pamAudioPopup(recording: PamAudioRecording): HTMLDivElement {
    const popup = document.createElement("div");
    popup.classList.add("popup", "pam-audio-popup");

    const title = document.createElement("h3");
    title.textContent = `Bot ${recording.bot_id} PAM audio`;
    popup.appendChild(title);
    line(popup, `Start: ${new Date(recording.start_time ?? 0).toLocaleString()}`);
    line(popup, `Length: ${formatLength(recording.duration)}`);
    if (recording.mission_name) {
        line(popup, `Mission: ${recording.mission_name}`);
    }

    const url = pamAudioDownloadURL([recording.path]);
    const audio = document.createElement("audio");
    audio.controls = true;
    audio.preload = "none";
    audio.src = url;

    const download = document.createElement("a");
    download.href = url;
    download.textContent = "Download";
    download.setAttribute("download", "");

    const actions = document.createElement("div");
    actions.classList.add("pam-audio-popup-actions");
    actions.appendChild(download);

    followPlayback(audio, recordingTimeRange(recording)?.[0]);

    for (const element of [audio, download]) {
        // A click elsewhere in the popup closes it
        element.addEventListener("click", (event) => event.stopPropagation());
    }
    popup.append(audio, actions);
    return popup;
}

// Players whose popup has closed; their pause event mustn't bring the playhead back
const closedPlayers = new WeakSet<HTMLAudioElement>();

/**
 * Report where the audio is to the playhead while it plays, pauses or is moved
 *
 * @param {HTMLAudioElement} audio The player
 * @param {number | undefined} start When the recording starts, in microseconds
 */
function followPlayback(audio: HTMLAudioElement, start: number | undefined) {
    if (start === undefined) {
        return;
    }
    let timer: ReturnType<typeof setInterval> | undefined;
    const show = () => {
        if (!closedPlayers.has(audio)) {
            setPamAudioPlayhead(start + audio.currentTime * 1e6);
        }
    };
    const stop = () => {
        clearInterval(timer);
        timer = undefined;
        show();
    };
    audio.addEventListener("playing", () => {
        closedPlayers.delete(audio);
        stop();
        timer = setInterval(show, PLAYHEAD_UPDATE_MS);
    });
    audio.addEventListener("pause", stop);
    audio.addEventListener("ended", stop);
    audio.addEventListener("seeked", show);
}

/**
 * Stop a PAM audio popup's player and clear the playhead whenever the popup leaves the map
 *
 * @param {Map} map The map
 */
export function stopPamAudioOnClose(map: Map) {
    map.getOverlays().on("remove", (event) => {
        const element = (event.element as Overlay).getElement();
        if (!element?.classList.contains("pam-audio-popup")) {
            return;
        }
        const audio = element.querySelector("audio");
        if (audio) {
            closedPlayers.add(audio);
            audio.pause();
        }
        setPamAudioPlayhead(null);
    });
}

/**
 * Close the PAM audio popups on the map
 *
 * @param {Map} map The map
 */
export function closePamAudioPopups(map: Map) {
    for (const overlay of [...map.getOverlays().getArray()]) {
        if (overlay.getElement()?.classList.contains("pam-audio-popup")) {
            map.removeOverlay(overlay);
        }
    }
}

/**
 * The highlighted track and marker of each recording made along the given tracks
 *
 * @param {Map} map The map, for popups and its projection
 * @param {PamAudioRecording[]} recordings Recordings on the hub
 * @param {{ [botId: string]: number[][] }} tracks Each bot's track from the open logs
 * @param {number[]} timeRange Only recordings overlapping this range, in microseconds
 * @returns {{ lines: Feature[]; markers: Feature[] }} Lines along the tracks, and a marker where each recording starts
 */
export function createPamAudioFeatures(
    map: Map,
    recordings: PamAudioRecording[],
    tracks: { [botId: string]: number[][] },
    timeRange: number[],
): { lines: Feature[]; markers: Feature[] } {
    const projection = map.getView().getProjection();
    const lines: Feature[] = [];
    const markers: Feature[] = [];

    for (const recording of recordings) {
        const track = tracks[String(recording.bot_id)];
        const range = recordingTimeRange(recording);
        if (!track || range === null || range[1] < timeRange[0] || range[0] > timeRange[1]) {
            continue;
        }
        const points = recordingTrack(track, recording).map((pt) => fromLonLat(pt, projection));
        if (points.length === 0) {
            continue;
        }

        if (points.length > 1) {
            const trackFeature = new Feature({ geometry: new LineString(points) });
            trackFeature.setStyle(trackStyle);
            lines.push(trackFeature);
        }

        const marker = new Feature({ geometry: new Point(points[0]), name: recording.path });
        marker.setStyle(markerStyle);
        Popup.addPopup(map, marker, pamAudioPopup(recording));
        markers.push(marker);
    }
    return { lines, markers };
}
