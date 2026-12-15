import { useContext, useId, useRef, useState } from "react";
import cloneDeep from "lodash/cloneDeep";
import isEqual from "lodash/isEqual";
import { Button, Dialog, DialogActions, DialogContent, DialogTitle } from "@mui/material";
import { mdiCheckboxMarkedCirclePlusOutline, mdiDownload, mdiPlay, mdiStop } from "@mdi/js";
import Icon from "@mdi/react";
import TakeControlDialog from "../components/__buttons__/TakeControl/TakeControlDialog/TakeControlDialog";
import { JaiaContext, JaiaDispatchContext } from "../context/JaiaContext";
import { JaiaActions } from "../context/jaia-actions";
import { isControllingClient, sendBotCommand } from "../utils/commands";
import { MDI_BUTTON_SIZE } from "../utils/constants";
import { CommandTarget, MissionAction, reviewTargets } from "./mission-command";
import "./MissionCommandButton.less";

interface Props {
    action: MissionAction;
    botID?: number;
    minimized?: boolean;
}

export function useCommandReview() {
    const [request, setRequest] = useState<Props>();
    const [open, setOpen] = useState(false);
    const [takeControl, setTakeControl] = useState(false);

    function review(action: MissionAction, botID?: number) {
        setRequest({ action, botID });
        const control = isControllingClient();
        setTakeControl(!control);
        setOpen(control);
    }

    const dialog = (
        <>
            <TakeControlDialog
                isVisible={takeControl}
                setIsTakeControlVisible={setTakeControl}
                setIsDialogVisible={setOpen}
            />
            {open && <CommandReview {...request} close={() => setOpen(false)} />}
        </>
    );
    return { review, dialog };
}

export default function MissionCommandButton({ action, botID, minimized }: Props) {
    const { review, dialog } = useCommandReview();
    const offload = action === "Offload" || action === "Retry";
    const stop = action === "Stop";
    const fleet = botID === undefined;
    const label = fleet ? `${action} fleet` : `${action} Bot ${botID}`;
    return (
        <div className="mission-command-trigger">
            <Button
                className={`jaia-button ${stop ? "stop" : ""}`}
                aria-label={label}
                aria-haspopup="dialog"
                onClick={() => review(action, botID)}
            >
                {fleet && !offload && (
                    <Icon path={stop ? mdiStop : mdiPlay} size={MDI_BUTTON_SIZE} />
                )}
                {offload ? (
                    <Icon path={mdiDownload} size={MDI_BUTTON_SIZE} />
                ) : minimized ? (
                    action
                ) : (
                    label
                )}
            </Button>
            {dialog}
        </div>
    );
}

function CommandReview({ action, botID, close }: Props & { close: () => void }) {
    const context = useContext(JaiaContext);
    const dispatch = useContext(JaiaDispatchContext);
    const titleID = useId();
    const offload = action === "Offload" || action === "Retry";
    const fleet = botID === undefined;
    // Packaged plans can still reference mutable waypoint locations.
    const snapshot = () => cloneDeep(reviewTargets(context, action, botID));
    const [rows, setRows] = useState(snapshot);
    const eligible = rows.filter((row) => row.command).map((row) => row.id);
    const [selected, setSelected] = useState(eligible);
    const targets = rows.filter((row) => selected.includes(row.id));
    const [changed, setChanged] = useState(false);
    const [results, setResults] = useState<string[]>(null);
    const sending = useRef(false);
    const control = isControllingClient();
    const scope = targets.length === 1 ? `Bot ${targets[0].id}` : `${targets.length} bots`;
    const override = targets[0]?.override;
    const ready = selected.length > 0 && control;

    function toggleBot(id: number) {
        setSelected(
            selected.includes(id) ? selected.filter((other) => other !== id) : [...selected, id],
        );
    }

    async function sendTarget(target: CommandTarget) {
        const [latest] = reviewTargets(context, action, botID, [target.id]);
        if (!isEqual(latest, target)) return "Skipped · status or plan changed";
        const command = latest.command;
        const response = await sendBotCommand(command);
        if (response.error) return "Failed · " + response.error.details;
        if (offload) return "Request sent · see Offload for progress";
        dispatch({ type: JaiaActions.SENT_COMMAND, command });
        return "Command sent";
    }

    async function confirm() {
        if (sending.current || !ready || !isControllingClient()) return;
        const current = reviewTargets(
            context,
            action,
            botID,
            targets.map((target) => target.id),
        );
        if (!isEqual(current, targets)) {
            const updated = snapshot();
            setRows(updated);
            setSelected(
                updated
                    .filter((row) => row.command && selected.includes(row.id))
                    .map((row) => row.id),
            );
            setChanged(true);
            return;
        }

        sending.current = true;
        const messages: string[] = [];
        setResults([]);
        for (const target of targets) {
            let result: string;
            if (!isControllingClient()) {
                result = "Skipped · control lost";
            } else {
                result = await sendTarget(target);
            }
            messages.push(`Bot ${target.id} · ${result}`);
            setResults([...messages]);
        }
        sending.current = false;
    }

    return (
        <Dialog
            open
            fullWidth
            maxWidth="xs"
            aria-labelledby={titleID}
            className="mission-command"
            onClose={() => {
                if (!sending.current) close();
            }}
        >
            <DialogTitle id={titleID}>
                {action} {fleet ? (offload ? "to hub" : "missions") : `Bot ${botID}`}
            </DialogTitle>
            {results ? (
                <>
                    <DialogContent aria-live="polite">
                        {results.map((message) => (
                            <p key={message}>{message}</p>
                        ))}
                        {results.length < targets.length && <p>Sending…</p>}
                    </DialogContent>
                    <DialogActions>
                        <button onClick={close} disabled={results.length < targets.length}>
                            Done
                        </button>
                    </DialogActions>
                </>
            ) : (
                <>
                    {!control && (
                        <p role="alert">
                            Another operator has control. Cancel and take control to continue.
                        </p>
                    )}
                    {changed && (
                        <p role="alert">
                            Status or plan changed. Nothing sent. Review the updated list.
                        </p>
                    )}
                    <DialogContent>
                        {action === "Start" && context.missionSet.getMissions().size > 0 && (
                            <p>
                                Active set · {context.missionSet.getName() || "Untitled"}
                                {context.missionSetHidden && " (hidden on map)"}
                            </p>
                        )}
                        {offload && (
                            <p>
                                Copy mission files from{" "}
                                {fleet ? "the selected bots" : `Bot ${botID}`} to the hub.
                            </p>
                        )}
                        {rows.length === 0 && (
                            <p>No bots connected. Reopen when fleet status is available.</p>
                        )}
                        {rows.some((row) => row.needsActivation) && (
                            <p>
                                {fleet ? (
                                    "To activate the fleet, use Tools → Activate all bots."
                                ) : (
                                    <>
                                        To activate this bot, open Commands and select{" "}
                                        <Icon
                                            path={mdiCheckboxMarkedCirclePlusOutline}
                                            size={0.8}
                                        />{" "}
                                        System Check.
                                    </>
                                )}
                            </p>
                        )}
                        {fleet && rows.length > 0 && (
                            <div className="target-summary">
                                <strong>
                                    {selected.length} of {rows.length} bots selected
                                </strong>
                                {eligible.length > 0 &&
                                    (eligible.length === selected.length ? (
                                        <button onClick={() => setSelected([])}>Clear all</button>
                                    ) : (
                                        <button onClick={() => setSelected(eligible)}>
                                            Select all eligible
                                        </button>
                                    ))}
                            </div>
                        )}
                        {rows.map((row) => (
                            <label key={row.id} className="target-row" data-disabled={!row.command}>
                                {fleet && (
                                    <input
                                        type="checkbox"
                                        aria-label={`Bot ${row.id}`}
                                        disabled={!row.command}
                                        checked={selected.includes(row.id)}
                                        onChange={() => toggleBot(row.id)}
                                    />
                                )}
                                <span
                                    className={row.needsActivation ? "needs-activation" : undefined}
                                >
                                    <strong>Bot {row.id}</strong> · {row.detail}
                                    {selected.includes(row.id) &&
                                        row.warnings?.map((warning) => (
                                            <small key={warning}>{warning}</small>
                                        ))}
                                </span>
                            </label>
                        ))}
                    </DialogContent>
                    <DialogActions>
                        <button onClick={close}>Cancel</button>
                        <button
                            className={action === "Stop" ? "stop" : "start"}
                            disabled={!ready}
                            onClick={confirm}
                        >
                            {override ? "Override & start" : action} {scope}
                        </button>
                    </DialogActions>
                </>
            )}
        </Dialog>
    );
}
