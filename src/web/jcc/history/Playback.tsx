import { useEffect, useMemo, useState } from "react";
import { mdiPause, mdiPlay, mdiSkipNext, mdiSkipPrevious } from "@mdi/js";
import Icon from "@mdi/react";
import sortedIndex from "lodash/sortedIndex";
import sortedLastIndex from "lodash/sortedLastIndex";
import { GAP_MS, MAX_FIXES, Tracks } from "./tracks";
import ReplayMap, { metrics } from "./ReplayMap";

interface Props {
    session: Tracks;
    dives: Tracks;
    preferDives: boolean;
    initialBot?: number;
    initialDive?: number;
    close: () => void;
}

const timestamp = new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
});

export default function Playback({
    session,
    dives,
    preferDives,
    initialBot,
    initialDive,
    close,
}: Props) {
    const [showDives, setShowDives] = useState(dives.size > 0 && (preferDives || !session.size));
    const source = showDives ? dives : session;
    const [bot, setBot] = useState(source.has(initialBot) ? String(initialBot) : "");
    const [metric, setMetric] = useState<keyof typeof metrics>("depth");
    const [speed, setSpeed] = useState(showDives ? 60 : 1);
    const [playing, setPlaying] = useState(false);
    const tracks = useMemo(
        () => (bot === "" ? source : new Map([[Number(bot), source.get(Number(bot))]])),
        [source, bot],
    );
    const times = useMemo(
        () =>
            [...new Set([...tracks.values()].flatMap((points) => points.map((p) => p.time)))].sort(
                (a, b) => a - b,
            ),
        [tracks],
    );
    const first = times[0],
        last = times.at(-1);
    const [cursor, setCursor] = useState<number>(() =>
        showDives && times.includes(initialDive) ? initialDive : undefined,
    );
    const time = cursor ?? last;
    const index = sortedLastIndex(times, time);
    const single = times.length < 2;

    function seek(next?: number) {
        setPlaying(false);
        setCursor(next);
    }
    function step(direction: number) {
        const next = direction < 0 ? sortedIndex(times, time) - 1 : index;
        if (times[next] !== undefined) seek(times[next]);
    }
    function toggle() {
        if (!playing && time === last) setCursor(first);
        setPlaying(!playing);
    }
    useEffect(() => {
        if (!playing) return;
        let previous = performance.now();
        const timer = setInterval(() => {
            const now = performance.now();
            const elapsed = now - previous;
            previous = now;
            setCursor((current) => Math.min(last, (current ?? first) + elapsed * speed));
        }, 100);
        return () => clearInterval(timer);
    }, [playing, speed, last, first]);
    useEffect(() => {
        if (time === last) setPlaying(false);
    }, [time, last]);

    return (
        <>
            <header>
                <h2>
                    History <span>Read-only</span>
                </h2>
                <button autoFocus onClick={close}>
                    Back to live
                </button>
            </header>
            {!source.size ? (
                <p className="empty-history">
                    No recorded positions yet. Return to live and wait for a bot location or load
                    dives in Data.
                </p>
            ) : (
                <>
                    <div className="history-options">
                        <select
                            aria-label="History source"
                            value={showDives ? "dives" : "session"}
                            onChange={(event) => {
                                seek();
                                setBot("");
                                const next = event.target.value === "dives";
                                setShowDives(next);
                                setSpeed(next ? 60 : 1);
                            }}
                        >
                            <option value="session" disabled={!session.size}>
                                Session tracks
                            </option>
                            <option value="dives" disabled={!dives.size}>
                                Filtered dives
                            </option>
                        </select>
                        <select
                            aria-label="History for bot"
                            value={bot}
                            onChange={(event) => {
                                seek();
                                setBot(event.target.value);
                            }}
                        >
                            <option value="">All bots</option>
                            {[...source.keys()]
                                .sort((a, b) => a - b)
                                .map((id) => (
                                    <option key={id} value={id}>
                                        Bot {id}
                                    </option>
                                ))}
                        </select>
                        <select
                            aria-label="Reading"
                            value={metric}
                            onChange={(event) =>
                                setMetric(event.target.value as keyof typeof metrics)
                            }
                        >
                            {Object.entries(metrics).map(([key, { label }]) => (
                                <option key={key} value={key}>
                                    {label}
                                </option>
                            ))}
                        </select>
                    </div>
                    <ReplayMap
                        tracks={tracks}
                        dives={showDives}
                        metric={metric}
                        time={times[index - 1]}
                    />
                    <section className="timeline">
                        <div className="history-info">
                            <time>{timestamp.format(time)}</time>
                            <span>
                                {single ? "One sample" : `Sample time ${index} of ${times.length}`}
                            </span>
                        </div>
                        <input
                            type="range"
                            aria-label="Playback time"
                            aria-valuetext={timestamp.format(time)}
                            min={first}
                            max={last}
                            step={1}
                            value={time}
                            disabled={single}
                            onChange={(event) => seek(event.target.valueAsNumber)}
                            onKeyDown={(event) => {
                                if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                                    event.preventDefault();
                                    step(event.key === "ArrowLeft" ? -1 : 1);
                                }
                            }}
                        />
                        <div className="history-info">
                            <span>{timestamp.format(first)}</span>
                            <span>{timestamp.format(last)}</span>
                        </div>
                        <div className="transport">
                            <button
                                aria-label="Previous sample time"
                                disabled={time === first}
                                onClick={() => step(-1)}
                            >
                                <Icon path={mdiSkipPrevious} size={1} />
                            </button>
                            <button
                                className="play"
                                aria-label={playing ? "Pause history" : "Play history"}
                                disabled={single}
                                onClick={toggle}
                            >
                                <Icon path={playing ? mdiPause : mdiPlay} size={1} />
                            </button>
                            <button
                                aria-label="Next sample time"
                                disabled={time === last}
                                onClick={() => step(1)}
                            >
                                <Icon path={mdiSkipNext} size={1} />
                            </button>
                            <select
                                aria-label="Playback speed"
                                value={speed}
                                disabled={single}
                                onChange={(event) => setSpeed(Number(event.target.value))}
                            >
                                {[1, 5, 10, 30, 60].map((value) => (
                                    <option key={value} value={value}>
                                        {value}×
                                    </option>
                                ))}
                            </select>
                        </div>
                        <p>
                            {showDives
                                ? "Last dive per bot · Filtered in Data · Temperature and salinity are dive means"
                                : `Last reported positions · Up to ${MAX_FIXES} fixes per bot in this tab · Paths break after ${GAP_MS / 1000} s gaps`}
                        </p>
                    </section>
                </>
            )}
        </>
    );
}
