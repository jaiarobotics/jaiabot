import { useContext } from "react";
import { mdiArrowRight, mdiAccessPoint, mdiDownload } from "@mdi/js";
import Icon from "@mdi/react";
import { JaiaContext, JaiaDispatchContext } from "../context/JaiaContext";
import { JaiaActions } from "../context/jaia-actions";
import { ButtonNames, ButtonTypes } from "../types/context-types";
import { WorkspaceDownloads } from "../components/DataOffloadPanel/DataOffloadPanel";
import { useCommandReview } from "./MissionCommandButton";
import { offloadGroups, offloadRows } from "./offload";
import "./OffloadWorkspace.less";

export default function OffloadWorkspace() {
    const context = useContext(JaiaContext);
    const dispatch = useContext(JaiaDispatchContext);
    const { review, dialog } = useCommandReview();
    const rows = [...offloadRows(context).values()];
    const ready = rows.filter((row) => row.action === "Offload").length;

    return (
        <section className="workspace-data workspace-offload">
            <header>
                <h2>Data offload</h2>
                <button
                    onClick={() =>
                        dispatch({
                            type: JaiaActions.CLICKED_BUTTON,
                            buttonName: ButtonNames.TASK_PACKET_FILTER,
                            buttonType: ButtonTypes.PANEL,
                        })
                    }
                >
                    View data <Icon path={mdiArrowRight} size={0.75} />
                </button>
            </header>
            <p>Copy mission files from bots to the hub.</p>
            <button
                className="offload-ready"
                aria-haspopup="dialog"
                disabled={!ready}
                onClick={() => review("Offload")}
            >
                <Icon path={mdiAccessPoint} size={0.9} /> Offload ready bots ({ready})
            </button>
            {!rows.length && <p>Waiting for bot status. No transfers reported.</p>}
            {offloadGroups.map((group) => {
                const items = rows.filter((row) => row.group === group);
                if (!items.length) return null;
                return (
                    <section key={group} aria-label={group} className="offload-group">
                        <h3>
                            {group} · {items.length}
                        </h3>
                        {items.map(({ id, detail, action, percent }) => (
                            <div className="offload-row" key={id}>
                                <div>
                                    <strong>Bot {id}</strong>
                                    <p>{detail}</p>
                                </div>
                                {action && (
                                    <button
                                        aria-label={`${action} Bot ${id}`}
                                        aria-haspopup="dialog"
                                        onClick={() => review(action, id)}
                                    >
                                        {action}
                                    </button>
                                )}
                                {percent != null && (
                                    <>
                                        <strong>{percent}%</strong>
                                        <progress
                                            aria-label={`Bot ${id} offload`}
                                            value={percent}
                                            max={100}
                                        />
                                    </>
                                )}
                            </div>
                        ))}
                    </section>
                );
            })}
            <h3 className="device-heading">
                <Icon path={mdiDownload} size={0.85} /> Download to this device
            </h3>
            <WorkspaceDownloads packets={context.taskPackets.getIncludedTaskPackets()} />
            {dialog}
        </section>
    );
}
