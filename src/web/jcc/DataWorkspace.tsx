import { ReactNode, useContext, useMemo } from "react";
import { mdiFullscreen, mdiFullscreenExit } from "@mdi/js";
import Icon from "@mdi/react";
import { JaiaContext, JaiaDispatchContext } from "../context/JaiaContext";
import { JaiaActions } from "../context/jaia-actions";
import { ButtonNames } from "../types/context-types";
import { LayerTitles, MapFeatureTypes } from "../types/openlayers-types";
import { layers } from "../openlayers/layers/layers";
import { PacketDownloads } from "../components/DataOffloadPanel/DataOffloadPanel";
import TaskPacketFilter from "../components/SettingsPanel/TaskPacketFilter/TaskPacketFilter";
import { formatUtime } from "../components/SettingsPanel/TaskPacketFilter/task-packet-filter-helpers";
import DiveCharts, { diveSamples } from "./DiveCharts";
import "./DataWorkspace.less";

interface Props {
    expanded: boolean;
    toggle: () => void;
    children: ReactNode;
}

export default function DataWorkspace({ expanded, toggle, children }: Props) {
    const {
        taskPackets,
        taskPacketFilter: filter,
        jaiaGlobal,
        visiblePanel,
    } = useContext(JaiaContext);
    const dispatch = useContext(JaiaDispatchContext);
    const bot = filter.getBotID();
    const included = taskPackets.getIncludedTaskPackets();
    const excluded = taskPackets.getExcludedTaskPackets();
    const bots = useMemo(() => {
        const ids = new Set(
            [...included, ...excluded].map((p) => p.bot_id).filter(Number.isFinite),
        );
        if (bot !== undefined) ids.add(bot);
        return [...ids].sort((a, b) => a - b);
    }, [included, excluded, bot]);
    const hidden = filter.getDeselectedMissionSetKeys();
    const lower = filter.getSliderLowerUtime();
    const upper = filter.getSliderUpperUtime();
    const packets = useMemo(
        () => filter.filter(included),
        [included, bot, JSON.stringify([...hidden]), lower, upper, filter.getAutoFollowUpper()],
    );
    const samples = useMemo(() => diveSamples(packets), [packets]);
    const { botID, startTime, type } = jaiaGlobal.getSelectedTaskPacket();
    const selected = useMemo(
        () =>
            visiblePanel === ButtonNames.TASK_PACKET_PANEL
                ? taskPackets.getTaskPacket(botID, startTime)
                : undefined,
        [visiblePanel, botID, startTime, included, excluded],
    );
    const showDetails = selected && filter.passes(selected);
    const dive = type === MapFeatureTypes.DIVE;
    const omitted = selected && excluded.includes(selected);
    const diveLayer = layers.getLayer(LayerTitles.DIVE_LAYER);

    return (
        <section className="workspace-data">
            <header>
                <h2>Task packet data</h2>
                <button onClick={toggle}>
                    <Icon path={expanded ? mdiFullscreenExit : mdiFullscreen} size={0.85} />
                    {expanded ? "Split view" : "Full data"}
                </button>
            </header>
            <div className="data-filters">
                <select
                    aria-label="Filter by bot"
                    value={bot ?? ""}
                    onChange={(event) =>
                        dispatch({
                            type: JaiaActions.CHANGE_TASK_PACKET_BOT,
                            botID:
                                event.target.value === "" ? undefined : Number(event.target.value),
                        })
                    }
                >
                    <option value="">All bots</option>
                    {bots.map((id) => (
                        <option key={id} value={id}>
                            Bot {id}
                        </option>
                    ))}
                </select>
                <details>
                    <summary>
                        Mission &amp; time{hidden.size || lower || upper ? " · Filtered" : ""}
                    </summary>
                    <TaskPacketFilter workspace />
                </details>
            </div>
            <section aria-label="Downloads" className="packet-downloads">
                <PacketDownloads packets={packets} />
                <p>
                    KMZ &amp; CSV · {packets.length} included{" "}
                    {packets.length === 1 ? "packet" : "packets"} matching filters
                    <br />
                    CTD · All available hub profiles
                </p>
            </section>
            {showDetails ? (
                <details
                    className="packet-details"
                    key={`${botID}/${startTime}/${type}`}
                    open={!dive || omitted}
                >
                    <summary>
                        Bot {botID} · {dive ? "Dive" : "Drift"} · {formatUtime(startTime)}{" "}
                        {omitted && "· Excluded"}
                    </summary>
                    {children}
                </details>
            ) : (
                !!samples.length && <p>Select a dive on the map or a chart to inspect it.</p>
            )}
            {!!samples.length && !diveLayer.getVisible() && (
                <button onClick={() => diveLayer.setVisible(true)}>Show dives on map</button>
            )}
            <DiveCharts samples={samples} selected={dive && showDetails ? selected : undefined} />
        </section>
    );
}
