import { useContext, useState } from "react";
import Dialog from "@mui/material/Dialog";
import { mdiHistory } from "@mdi/js";
import Icon from "@mdi/react";
import { JaiaContext } from "../../context/JaiaContext";
import { ButtonNames } from "../../types/context-types";
import { BotModes, NodeTypes } from "../../types/jaia-system-types";
import { MapModes } from "../../types/openlayers-types";
import { UNASSIGNED_ID } from "../../utils/constants";
import { recordedDives, sessionTracks, Tracks } from "./tracks";
import Playback from "./Playback";
import "./History.less";

export default function HistoryButton() {
    const { jaiaGlobal, missionSet, taskPacketFilter, taskPackets, bots, visiblePanel } =
        useContext(JaiaContext);
    const [snapshot, setSnapshot] = useState<{ session: Tracks; dives: Tracks }>();
    const selected = jaiaGlobal.getSelectedNode();
    const busy =
        jaiaGlobal.getMapMode() !== MapModes.DEFAULT ||
        missionSet.getMissionIDInEditMode() !== UNASSIGNED_ID ||
        jaiaGlobal.getZoneInEditMode() !== UNASSIGNED_ID ||
        (selected.type === NodeTypes.BOT &&
            bots.getBot(selected.id)?.getMode() === BotModes.REMOTE_CONTROL);
    const packet = jaiaGlobal.getSelectedTaskPacket();
    const dataOpen =
        visiblePanel === ButtonNames.TASK_PACKET_FILTER ||
        visiblePanel === ButtonNames.TASK_PACKET_PANEL;

    function open() {
        const session: Tracks = new Map();
        for (const [id, points] of sessionTracks) session.set(id, points.slice());
        setSnapshot({
            session,
            dives: recordedDives(taskPacketFilter.filter(taskPackets.getIncludedTaskPackets())),
        });
    }

    const close = () => setSnapshot(undefined);
    return (
        <>
            <button
                className="open-history"
                disabled={busy}
                title={
                    busy
                        ? "Finish editing or controlling the bot to review history"
                        : "Review recorded positions"
                }
                onClick={open}
            >
                <Icon path={mdiHistory} size={0.85} /> History
            </button>
            {snapshot && (
                <Dialog
                    open
                    fullScreen
                    onClose={close}
                    className="jcc-history"
                    aria-label="Historical playback"
                >
                    <Playback
                        {...snapshot}
                        preferDives={dataOpen}
                        initialDive={
                            visiblePanel === ButtonNames.TASK_PACKET_PANEL
                                ? Math.floor(packet.startTime / 1000)
                                : undefined
                        }
                        initialBot={
                            !dataOpen && selected.type === NodeTypes.BOT ? selected.id : undefined
                        }
                        close={close}
                    />
                </Dialog>
            )}
        </>
    );
}
