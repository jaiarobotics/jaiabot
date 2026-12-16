import { useEffect, useState } from "react";
import IconButton from "@mui/material/IconButton";
import LinearProgress from "@mui/material/LinearProgress";
import RefreshIcon from "@mui/icons-material/Refresh";

import {
    PamAudioQuery_Action,
    PamAudioRecording,
    PamAudioRecording_State,
    PamAudioResponse,
    PamAudioTransfer,
    PamAudioTransfer_State,
} from "@proto/jaiabot/messages/rest_api";
import { BotType } from "@proto/jaiabot/messages/node";
import { bots } from "../../../data/bots/bots";
import { jaia_rest_api } from "../../../utils/jaia-rest-api";
import { error, success } from "../../../utils/notifications";
import "./PamAudio.less";

export const TRANSFER_POLL_MS = 2000;

/**
 * Sends a PAM audio request for one bot
 *
 * @param {PamAudioQuery_Action} action What to do
 * @param {number} botID The bot whose recordings to act on
 * @param {string[]} audioFiles Recordings to copy, for DOWNLOAD
 * @returns {Promise<PamAudioResponse>} The recordings and the latest copy's progress
 */
async function pamAudioRequest(
    action: PamAudioQuery_Action,
    botID: number,
    audioFiles: string[] = [],
): Promise<PamAudioResponse> {
    const response = await jaia_rest_api.request({
        target: { bots: [botID] },
        pam_audio: { action, bot_id: botID, audio_file: audioFiles },
    });
    return response.pam_audio ?? { recordings: [] };
}

export function formatDuration(seconds?: number) {
    if (seconds === undefined) {
        return "";
    }
    const total = Math.round(seconds);
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const secs = String(total % 60).padStart(2, "0");
    return hours > 0
        ? `${hours}:${String(minutes).padStart(2, "0")}:${secs}`
        : `${minutes}:${secs}`;
}

export function formatSize(bytes?: string | number) {
    if (bytes === undefined) {
        return "";
    }
    const megabytes = Number(bytes) / 1e6;
    return megabytes >= 1000 ? `${(megabytes / 1000).toFixed(1)} GB` : `${megabytes.toFixed(1)} MB`;
}

function formatStart(startTime?: string | number) {
    return startTime === undefined ? "" : new Date(Number(startTime) / 1000).toLocaleString();
}

const STATE_LABELS: { [state: string]: string } = {
    [PamAudioRecording_State.RECORDING]: "Recording",
    [PamAudioRecording_State.ON_BOT]: "On bot",
    [PamAudioRecording_State.ON_HUB]: "On hub",
};

/**
 * Lists a PAM bot's audio recordings and copies the chosen ones to the Hub
 */
export default function PamAudio() {
    const pamBotIDs = [...bots.getBots().values()]
        .filter((bot) => bot.getBotType() === BotType.PAM)
        .map((bot) => bot.getBotID());

    const [chosenBotID, setBotID] = useState<number | undefined>();
    const botID = chosenBotID ?? pamBotIDs[0];
    const [recordings, setRecordings] = useState<PamAudioRecording[] | undefined>();
    const [chosen, setChosen] = useState<Set<string>>(new Set());
    const [loading, setLoading] = useState(false);
    const [transfer, setTransfer] = useState<PamAudioTransfer | undefined>();

    const copying = transfer?.state === PamAudioTransfer_State.IN_PROGRESS;

    const list = async (listBotID: number) => {
        setLoading(true);
        try {
            const response = await pamAudioRequest(PamAudioQuery_Action.LIST, listBotID);
            setRecordings(response.recordings);
            setTransfer(response.transfer);
            setChosen(new Set());
        } catch (e) {
            setRecordings(undefined);
            error(`Could not list PAM audio on Bot ${listBotID}: ${(e as Error).message}`);
        } finally {
            setLoading(false);
        }
    };

    const copyToHub = async () => {
        if (botID === undefined) {
            return;
        }
        try {
            const response = await pamAudioRequest(PamAudioQuery_Action.DOWNLOAD, botID, [
                ...chosen,
            ]);
            setTransfer(response.transfer);
        } catch (e) {
            error(`Could not copy PAM audio from Bot ${botID}: ${(e as Error).message}`);
        }
    };

    useEffect(() => {
        if (!copying || botID === undefined) {
            return;
        }
        const timer = setInterval(async () => {
            try {
                const response = await pamAudioRequest(PamAudioQuery_Action.TRANSFER_STATUS, botID);
                const latest = response.transfer;
                setTransfer(latest);
                if (latest?.state === PamAudioTransfer_State.SUCCEEDED) {
                    success(
                        `Copied ${latest.audio_file.length} PAM recording(s) from Bot ${botID} to the Hub`,
                    );
                    list(botID);
                } else if (latest?.state === PamAudioTransfer_State.FAILED) {
                    error(`Copying PAM audio from Bot ${botID} failed: ${latest.error}`);
                    list(botID);
                }
            } catch (e) {
                // The next poll tries again
            }
        }, TRANSFER_POLL_MS);
        return () => clearInterval(timer);
    }, [copying, botID]);

    useEffect(() => {
        if (botID !== undefined) {
            list(botID);
        }
    }, [botID]);

    if (pamBotIDs.length === 0) {
        return null;
    }

    const toggle = (audioFile: string) => {
        const next = new Set(chosen);
        if (next.has(audioFile)) {
            next.delete(audioFile);
        } else {
            next.add(audioFile);
        }
        setChosen(next);
    };

    return (
        <div className="pam-audio">
            <div className="pam-audio-controls">
                <select
                    aria-label="pam-audio-bot"
                    className="pam-audio-control"
                    value={botID}
                    onChange={(event) => {
                        setBotID(Number(event.target.value));
                        setRecordings(undefined);
                        setChosen(new Set());
                    }}
                >
                    {pamBotIDs.map((id) => (
                        <option key={id} value={id}>
                            Bot {id}
                        </option>
                    ))}
                </select>
                <IconButton
                    aria-label="refresh-pam-audio"
                    title="Refresh"
                    size="small"
                    disabled={loading || botID === undefined}
                    onClick={() => botID !== undefined && list(botID)}
                >
                    <RefreshIcon />
                </IconButton>
                <button
                    aria-label="copy-pam-audio"
                    className="pam-audio-control copy-to-hub"
                    disabled={chosen.size === 0 || copying}
                    onClick={copyToHub}
                >
                    Copy to Hub
                </button>
            </div>

            {copying && (
                <div className="pam-audio-progress">
                    <div>
                        Copying {transfer?.audio_file.length} recording(s):{" "}
                        {transfer?.percentage ?? 0}%
                    </div>
                    <LinearProgress variant="determinate" value={transfer?.percentage ?? 0} />
                </div>
            )}

            {loading && recordings === undefined && (
                <div className="pam-audio-empty">Listing recordings on Bot {botID}...</div>
            )}

            {recordings !== undefined && recordings.length === 0 && (
                <div className="pam-audio-empty">No recordings on Bot {botID}</div>
            )}

            {recordings !== undefined && recordings.length > 0 && (
                <table className="pam-audio-table">
                    <thead>
                        <tr>
                            <th></th>
                            <th>Start</th>
                            <th>Length</th>
                            <th>Size</th>
                            <th>Mission</th>
                            <th>Status</th>
                        </tr>
                    </thead>
                    <tbody>
                        {recordings.map((recording) => (
                            <tr key={recording.audio_file}>
                                <td>
                                    <input
                                        type="checkbox"
                                        aria-label={`choose-${recording.audio_file}`}
                                        disabled={
                                            recording.state !== PamAudioRecording_State.ON_BOT ||
                                            copying
                                        }
                                        checked={chosen.has(recording.audio_file)}
                                        onChange={() => toggle(recording.audio_file)}
                                    />
                                </td>
                                <td>{formatStart(recording.start_time)}</td>
                                <td>{formatDuration(recording.duration)}</td>
                                <td>{formatSize(recording.size)}</td>
                                <td>{recording.mission_name ?? ""}</td>
                                <td>{STATE_LABELS[recording.state] ?? recording.state}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
        </div>
    );
}
