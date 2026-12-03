import React, { useEffect, useState } from "react";

import { ExtractFormat, LogApi, LogStream, LogStreams } from "../model/LogApi";

interface Props {
    logName: string;
    onClose: () => void;
}

function streamKey(stream: LogStream) {
    return `${stream.group}\n${stream.type}`;
}

export function formatBytes(bytes: number) {
    const units: [number, string][] = [
        [1e9, "GB"],
        [1e6, "MB"],
        [1e3, "kB"],
    ];

    for (const [size, unit] of units) {
        if (bytes >= size) {
            return `${(bytes / size).toFixed(1)} ${unit}`;
        }
    }

    return `${Math.round(bytes)} B`;
}

/**
 * Bytes a stream takes in an extract that keeps at most one entry per 1/maxFrequency seconds (per scheme)
 *
 * @param {LogStream} stream The stream
 * @param {number | null} maxFrequency Maximum rate (Hz), or null for every entry
 * @returns {number} Estimated size in bytes
 */
export function estimatedStreamBytes(stream: LogStream, maxFrequency: number | null) {
    if (maxFrequency == null || stream.entries == 0) {
        return stream.bytes;
    }

    const duration = (stream.lastUtime - stream.firstUtime) / 1e6;
    const kept = Math.min(
        stream.entries,
        stream.schemes.length * (Math.floor(duration * maxFrequency) + 1),
    );
    return (stream.bytes * kept) / stream.entries;
}

export function ExportDialog(props: Props) {
    const [logStreams, setLogStreams] = useState<LogStreams | null>(null);
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [maxRateText, setMaxRateText] = useState("");
    const [format, setFormat] = useState<ExtractFormat>("HDF5");
    const [message, setMessage] = useState<string | null>("Loading streams...");
    const [isDownloading, setIsDownloading] = useState(false);

    useEffect(() => {
        LogApi.getStreams(props.logName)
            .then((result) => {
                setLogStreams(result);
                setMessage(null);
            })
            .catch((error) => {
                setMessage(`Error loading streams: ${error.message}`);
            });
    }, [props.logName]);

    const maxFrequency = maxRateText.trim() == "" ? null : Number(maxRateText);
    const maxFrequencyValid = maxFrequency == null || (isFinite(maxFrequency) && maxFrequency > 0);

    const streams = logStreams?.streams ?? [];
    const selectedStreams = streams.filter((stream) => selected.has(streamKey(stream)));
    const estimatedTotal = selectedStreams.reduce(
        (total, stream) =>
            total + estimatedStreamBytes(stream, maxFrequencyValid ? maxFrequency : null),
        0,
    );

    function toggle(stream: LogStream) {
        const newSelected = new Set(selected);
        const key = streamKey(stream);
        if (newSelected.has(key)) {
            newSelected.delete(key);
        } else {
            newSelected.add(key);
        }
        setSelected(newSelected);
    }

    function download() {
        setIsDownloading(true);
        setMessage("Building the extract...");

        LogApi.downloadExtract({
            log: props.logName,
            streams: selectedStreams.map((stream) => ({ group: stream.group, type: stream.type })),
            maxFrequency: maxFrequency,
            format: format,
        })
            .then(() => setMessage(null))
            .catch((error) => setMessage(`Export failed: ${error.message}`))
            .finally(() => setIsDownloading(false));
    }

    const rows = streams.map((stream) => {
        const key = streamKey(stream);
        const isSelected = selected.has(key);
        const estimate = estimatedStreamBytes(stream, maxFrequencyValid ? maxFrequency : null);

        return (
            <tr key={key} className={isSelected ? "selected" : ""} onClick={() => toggle(stream)}>
                <td>
                    <input type="checkbox" checked={isSelected} readOnly />
                </td>
                <td>{stream.group}</td>
                <td>{stream.type}</td>
                <td className="rightJustify">{stream.entries}</td>
                <td className="rightJustify">{stream.rate.toFixed(2)}</td>
                <td className="rightJustify">{formatBytes(stream.bytes)}</td>
                <td className="rightJustify">{isSelected ? formatBytes(estimate) : ""}</td>
            </tr>
        );
    });

    return (
        <div className="exportDialog dialog">
            <div className="dialogHeader">Export streams from {props.logName}</div>

            <div className="section exportStreamList">
                <table>
                    <thead>
                        <tr>
                            <th></th>
                            <th>Group</th>
                            <th>Type</th>
                            <th className="rightJustify">Entries</th>
                            <th className="rightJustify">Rate (Hz)</th>
                            <th className="rightJustify">Size</th>
                            <th className="rightJustify">In export</th>
                        </tr>
                    </thead>
                    <tbody>{rows}</tbody>
                </table>
            </div>

            <div className="section horizontal flexbox exportOptions">
                <button
                    className="padded"
                    onClick={() => setSelected(new Set(streams.map(streamKey)))}
                >
                    Select all
                </button>
                <button className="padded" onClick={() => setSelected(new Set())}>
                    Select none
                </button>
                <label>
                    Maximum rate (Hz)
                    <input
                        type="number"
                        min="0"
                        step="any"
                        placeholder="every entry"
                        value={maxRateText}
                        onChange={(evt) => setMaxRateText(evt.target.value)}
                    />
                </label>
                <label>
                    Format
                    <select
                        value={format}
                        onChange={(evt) => setFormat(evt.target.value as ExtractFormat)}
                    >
                        <option value="HDF5">HDF5 (.h5)</option>
                        <option value="CSV">CSV (.zip, one file per stream)</option>
                        <option value="GOBY">Goby log (.goby)</option>
                    </select>
                </label>
            </div>

            <div className="section">
                <div>
                    <b>Estimated size: {formatBytes(estimatedTotal)}</b> ({selectedStreams.length}{" "}
                    of {streams.length} streams)
                </div>
                <div className="exportNote">
                    Sizes are of the data in the .goby log. HDF5 and CSV files are usually larger.
                    {format == "GOBY" && logStreams != null
                        ? ` A .goby extract also carries up to ${formatBytes(logStreams.overheadBytes)} of message definitions.`
                        : ""}
                </div>
                {maxFrequencyValid ? null : (
                    <div className="exportError">The maximum rate must be a positive number.</div>
                )}
                {message ? <div className="exportMessage">{message}</div> : null}
            </div>

            <div className="buttonSection section">
                <button className="padded" onClick={props.onClose}>
                    Close
                </button>
                <button
                    className="padded"
                    onClick={download}
                    disabled={selectedStreams.length == 0 || !maxFrequencyValid || isDownloading}
                >
                    Download
                </button>
            </div>
        </div>
    );
}
