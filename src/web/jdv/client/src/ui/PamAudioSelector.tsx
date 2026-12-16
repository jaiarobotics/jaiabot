import React, { useEffect, useState } from "react";

export interface PamAudioRecording {
    path: string;
    bot_id?: number;
    fleet_id?: number;
    start_time?: string;
    duration?: number;
    size: number;
    mission_name?: string;
}

interface Props {
    onClose: () => void;
}

export function pamAudioDownloadURL(paths: string[]) {
    return `/jdv/pam-audio/download?files=${encodeURIComponent(paths.join(","))}`;
}

/**
 * Starts the browser's own download, which streams to disk rather than through memory
 */
export function download(paths: string[]) {
    const link = document.createElement("a");
    link.href = pamAudioDownloadURL(paths);
    document.body.appendChild(link);
    link.click();
    link.remove();
}

function formatDuration(seconds?: number) {
    if (seconds === undefined || seconds === null) {
        return "";
    }
    const total = Math.round(seconds);
    const minutes = Math.floor(total / 60);
    return `${minutes}:${String(total % 60).padStart(2, "0")}`;
}

function formatSize(bytes: number) {
    const megabytes = bytes / 1e6;
    return megabytes >= 1000 ? `${(megabytes / 1000).toFixed(1)} GB` : `${megabytes.toFixed(1)} MB`;
}

function localDate(startTime?: string) {
    if (!startTime) {
        return "";
    }
    const date = new Date(startTime);
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * Lists the PAM audio recordings copied to the hub and downloads the chosen ones
 */
export default function PamAudioSelector(props: Props) {
    const [recordings, setRecordings] = useState<PamAudioRecording[] | undefined>();
    const [loadError, setLoadError] = useState<string | undefined>();
    const [botFilter, setBotFilter] = useState("");
    const [missionFilter, setMissionFilter] = useState("");
    const [fromDate, setFromDate] = useState("");
    const [toDate, setToDate] = useState("");
    const [chosen, setChosen] = useState<Set<string>>(new Set());

    useEffect(() => {
        fetch("/jdv/pam-audio")
            .then((response) => response.json())
            .then((result) => {
                if (result.error) {
                    throw new Error(result.error);
                }
                setRecordings(result);
            })
            .catch((error) => setLoadError(String(error)));
    }, []);

    const all = recordings ?? [];
    const botIDs = [...new Set(all.map((r) => r.bot_id).filter((id) => id !== undefined))].sort(
        (a, b) => (a as number) - (b as number),
    );
    const missions = [...new Set(all.map((r) => r.mission_name).filter((name) => name))].sort();

    const shown = all.filter((recording) => {
        const date = localDate(recording.start_time);
        return (
            (botFilter === "" || String(recording.bot_id) === botFilter) &&
            (missionFilter === "" || recording.mission_name === missionFilter) &&
            (fromDate === "" || date >= fromDate) &&
            (toDate === "" || date <= toDate)
        );
    });

    const toggle = (path: string) => {
        const next = new Set(chosen);
        if (next.has(path)) {
            next.delete(path);
        } else {
            next.add(path);
        }
        setChosen(next);
    };

    const chosenShown = shown.filter((recording) => chosen.has(recording.path));

    return (
        <div className="logSelector dialog">
            <div className="dialogHeader">PAM Audio</div>
            <div className="section">
                <div className="dialogSectionHeader">Filters</div>
                <div
                    className="horizontal flexbox equal"
                    style={{ justifyContent: "space-between", alignItems: "center" }}
                >
                    Bot
                    <select
                        aria-label="pam-audio-bot"
                        className="padded log"
                        value={botFilter}
                        onChange={(event) => setBotFilter(event.target.value)}
                    >
                        <option value="">All</option>
                        {botIDs.map((id) => (
                            <option key={id} value={String(id)}>
                                {id}
                            </option>
                        ))}
                    </select>
                    Mission
                    <select
                        aria-label="pam-audio-mission"
                        className="padded log"
                        value={missionFilter}
                        onChange={(event) => setMissionFilter(event.target.value)}
                    >
                        <option value="">All</option>
                        {missions.map((name) => (
                            <option key={name} value={name}>
                                {name}
                            </option>
                        ))}
                    </select>
                    From
                    <input
                        type="date"
                        aria-label="pam-audio-from"
                        value={fromDate}
                        onChange={(event) => setFromDate(event.target.value)}
                    />
                    To
                    <input
                        type="date"
                        aria-label="pam-audio-to"
                        value={toDate}
                        onChange={(event) => setToDate(event.target.value)}
                    />
                </div>
            </div>

            <div className="section">
                <div className="logHeaderRow">
                    <div className="smallCell logHeader"></div>
                    <div className="smallCell logHeader">Bot</div>
                    <div className="bigCell logHeader">Start time</div>
                    <div className="smallCell logHeader">Length</div>
                    <div className="bigCell logHeader">Mission</div>
                    <div className="bigCell logHeader rightJustify">Size</div>
                </div>
                <div className="list">
                    {loadError && (
                        <div className="padded">Could not list PAM audio: {loadError}</div>
                    )}
                    {recordings === undefined && !loadError && (
                        <div className="padded">Loading...</div>
                    )}
                    {recordings !== undefined && shown.length === 0 && (
                        <div className="padded">No PAM audio on the hub</div>
                    )}
                    {shown.map((recording) => (
                        <div
                            key={recording.path}
                            className={
                                "padded listItem " + (chosen.has(recording.path) ? "selected" : "")
                            }
                            onClick={() => toggle(recording.path)}
                        >
                            <div className="smallCell">
                                <input
                                    type="checkbox"
                                    aria-label={`choose-${recording.path}`}
                                    checked={chosen.has(recording.path)}
                                    onChange={() => toggle(recording.path)}
                                    onClick={(event) => event.stopPropagation()}
                                />
                            </div>
                            <div className="smallCell">{recording.bot_id}</div>
                            <div className="bigCell">
                                {recording.start_time
                                    ? new Date(recording.start_time).toLocaleString()
                                    : ""}
                            </div>
                            <div className="smallCell">{formatDuration(recording.duration)}</div>
                            <div className="bigCell">{recording.mission_name ?? ""}</div>
                            <div className="bigCell rightJustify">{formatSize(recording.size)}</div>
                        </div>
                    ))}
                </div>
            </div>

            <div className="buttonSection section">
                <div className="spacer"></div>
                <button className="padded" onClick={props.onClose}>
                    Close
                </button>
                <button
                    aria-label="download-pam-audio"
                    className="padded"
                    disabled={chosenShown.length === 0}
                    onClick={() => download(chosenShown.map((r) => r.path))}
                >
                    {chosenShown.length > 1 ? `Download ${chosenShown.length} (zip)` : "Download"}
                </button>
            </div>
        </div>
    );
}
