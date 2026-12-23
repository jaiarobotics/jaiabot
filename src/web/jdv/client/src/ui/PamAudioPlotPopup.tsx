import React, { useEffect } from "react";

import { formatLength, recordingTimeRange } from "./PamAudioMap";
import { PamAudioRecording, pamAudioDownloadURL } from "./PamAudioSelector";
import { PLAYHEAD_UPDATE_MS } from "./PamAudioPlayhead";

export const PAM_AUDIO_POPUP_WIDTH = 300;

export interface OpenPamAudio {
    recording: PamAudioRecording;
    // Where the plots were clicked, in microseconds
    t: number;
    left: number;
    top: number;
}

interface Props extends OpenPamAudio {
    onClose: () => void;
    // The time being played, in microseconds
    onPlayhead: (t: number) => void;
}

/**
 * A recording's player over the plots, starting where they were clicked
 */
export default function PamAudioPlotPopup(props: Props) {
    const { recording } = props;
    const audioRef = React.useRef<HTMLAudioElement>(null);
    const recordingStart = recordingTimeRange(recording)?.[0] ?? props.t;
    const offset = Math.min(Math.max((props.t - recordingStart) / 1e6, 0), recording.duration ?? 0);

    const onPlayhead = React.useRef(props.onPlayhead);
    onPlayhead.current = props.onPlayhead;

    // Safari can ignore a start position set before the audio loads, so it's set again once it has
    const pendingStart = React.useRef<number | null>(offset);

    const playPosition = () => {
        const audio = audioRef.current;
        if (!audio || (audio.readyState === 0 && pendingStart.current !== null)) {
            return pendingStart.current ?? offset;
        }
        return audio.currentTime;
    };
    const showPlayhead = () => onPlayhead.current(recordingStart + playPosition() * 1e6);

    function playFrom(seconds: number) {
        pendingStart.current = seconds;
        if (audioRef.current) {
            audioRef.current.currentTime = seconds;
        }
        showPlayhead();
    }

    useEffect(() => playFrom(offset), [props.t]);

    useEffect(() => {
        const audio = audioRef.current;
        let timer: ReturnType<typeof setInterval> | undefined;
        const stop = () => {
            clearInterval(timer);
            timer = undefined;
            showPlayhead();
        };
        const start = () => {
            pendingStart.current = null;
            stop();
            timer = setInterval(showPlayhead, PLAYHEAD_UPDATE_MS);
        };
        const applyPendingStart = () => {
            if (pendingStart.current !== null) {
                audio.currentTime = pendingStart.current;
            }
        };

        audio.addEventListener("playing", start);
        audio.addEventListener("pause", stop);
        audio.addEventListener("ended", stop);
        audio.addEventListener("seeked", showPlayhead);
        audio.addEventListener("loadedmetadata", applyPendingStart);

        const closeOnEscape = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                props.onClose();
            }
        };
        document.addEventListener("keydown", closeOnEscape);

        return () => {
            clearInterval(timer);
            audio.removeEventListener("playing", start);
            audio.removeEventListener("pause", stop);
            audio.removeEventListener("ended", stop);
            audio.removeEventListener("seeked", showPlayhead);
            audio.removeEventListener("loadedmetadata", applyPendingStart);
            document.removeEventListener("keydown", closeOnEscape);
        };
    }, []);

    // Placed where first clicked, then wherever it is dragged by its title
    const popupRef = React.useRef<HTMLDivElement>(null);
    const [position, setPosition] = React.useState({ left: props.left, top: props.top });

    function startDrag(event: React.PointerEvent) {
        if (event.button !== 0 || (event.target as HTMLElement).closest("button")) {
            return;
        }
        event.preventDefault();
        const popup = popupRef.current;
        const area = () => popup.parentElement.getBoundingClientRect();
        // Measured against the plot area, so the popup stays under the mouse if it scrolls
        const start = area();
        const grab = {
            x: event.clientX - start.left - position.left,
            y: event.clientY - start.top - position.top,
        };
        const maxLeft = Math.max(start.width - popup.offsetWidth, 0);
        let mouse = { x: event.clientX, y: event.clientY };

        const follow = () => {
            const now = area();
            setPosition({
                left: Math.min(Math.max(mouse.x - now.left - grab.x, 0), maxLeft),
                top: Math.max(mouse.y - now.top - grab.y, 0),
            });
        };
        const move = (moveEvent: PointerEvent) => {
            mouse = { x: moveEvent.clientX, y: moveEvent.clientY };
            follow();
        };
        const stop = () => {
            document.removeEventListener("pointermove", move);
            document.removeEventListener("scroll", follow, true);
            document.removeEventListener("pointerup", stop);
            document.removeEventListener("pointercancel", stop);
        };
        document.addEventListener("pointermove", move);
        document.addEventListener("scroll", follow, true);
        document.addEventListener("pointerup", stop);
        document.addEventListener("pointercancel", stop);
    }

    function playFromStart() {
        playFrom(0);
        audioRef.current.play()?.catch(() => {});
    }

    const url = pamAudioDownloadURL([recording.path]);

    return (
        <div
            className="popup pam-audio-popup pamAudioPlotPopup"
            data-testid="pam-audio-plot-popup"
            ref={popupRef}
            style={{ left: position.left, top: position.top }}
        >
            <div className="pam-audio-popup-header" onPointerDown={startDrag}>
                <h3>Bot {recording.bot_id} PAM audio</h3>
                <button
                    className="pam-audio-popup-close"
                    aria-label="close-pam-audio"
                    title="Close (Esc)"
                    onClick={props.onClose}
                >
                    ×
                </button>
            </div>
            <p>Start: {new Date(recording.start_time ?? 0).toLocaleString()}</p>
            <p>Length: {formatLength(recording.duration)}</p>
            {recording.mission_name && <p>Mission: {recording.mission_name}</p>}
            <audio ref={audioRef} controls preload="none" src={url} />
            <div className="pam-audio-popup-actions">
                <button onClick={playFromStart}>Play from start</button>
                <a href={url} download>
                    Download
                </a>
            </div>
        </div>
    );
}
