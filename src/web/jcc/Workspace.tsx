import { ReactNode, useContext, useLayoutEffect, useRef, useState } from "react";
import Icon from "@mdi/react";
import {
    mdiAccessPoint,
    mdiChartLine,
    mdiChevronRight,
    mdiCog,
    mdiDownload,
    mdiMapMarkerPath,
    mdiLayersOutline,
    mdiViewList,
    mdiTools,
    mdiFullscreen,
    mdiFullscreenExit,
    mdiDockRight,
    mdiChevronLeft,
} from "@mdi/js";
import { JaiaContext, JaiaDispatchContext } from "../context/JaiaContext";
import { JaiaActions } from "../context/jaia-actions";
import { ButtonNames, ButtonTypes } from "../types/context-types";
import { MapModes } from "../types/openlayers-types";
import { NodeTypes } from "../types/jaia-system-types";
import { GridPlanningStates } from "../data/survey_planner/grid-plan";
import { CLOUD_HUB_ID, UNASSIGNED_ID } from "../utils/constants";
import NodeList from "../components/NodeList/NodeList";
import { nodeStatus } from "../components/NodeList/node-status";
import NotificationDot from "../components/NotificationDot/NotificationDot";
import DataWorkspace from "./DataWorkspace";
import PanelDivider from "./PanelDivider";
import MissionCommandButton from "./MissionCommandButton";
import Planner from "./Planner";
import MapWorkspace from "./MapWorkspace";
import LivePaths from "./LivePaths";
import WorkspaceTools from "./WorkspaceTools";
import "./Workspace.less";

const workspaces = [
    { name: "Fleet", icon: mdiAccessPoint, panel: ButtonNames.NONE },
    { name: "Missions", icon: mdiViewList, panel: ButtonNames.MISSIONS_PANEL },
    { name: "Planner", icon: mdiMapMarkerPath, panel: ButtonNames.PLANNER },
    { name: "Data", icon: mdiChartLine, panel: ButtonNames.TASK_PACKET_FILTER },
    { name: "Offload", icon: mdiDownload, panel: ButtonNames.DATA_OFFLOAD_PANEL },
    { name: "Map", icon: mdiLayersOutline, panel: ButtonNames.WORKSPACE_MAP },
    { name: "Tools", icon: mdiTools, panel: ButtonNames.WORKSPACE_TOOLS },
    { name: "Settings", icon: mdiCog, panel: ButtonNames.SETTINGS_PANEL },
];

function workspaceFor(panel: ButtonNames) {
    switch (panel) {
        case ButtonNames.SURVEY_TOOL:
            return ButtonNames.PLANNER;
        case ButtonNames.WAYPOINT_PANEL:
        case ButtonNames.ROUTING_PANEL:
            return ButtonNames.MISSIONS_PANEL;
        case ButtonNames.EXCLUSION_ZONES_PANEL:
        case ButtonNames.ZONE_VERTEX_PANEL:
            return ButtonNames.WORKSPACE_MAP;
        case ButtonNames.TASK_PACKET_PANEL:
        case ButtonNames.DEPTH_MAP_3D:
            return ButtonNames.TASK_PACKET_FILTER;
        default:
            return workspaces.some((item) => item.panel === panel)
                ? panel
                : ButtonNames.WORKSPACE_TOOLS;
    }
}

interface Props {
    map: ReactNode;
    panel: ReactNode;
    details: ReactNode;
}

export default function Workspace({ map, panel, details }: Props) {
    const context = useContext(JaiaContext);
    const dispatch = useContext(JaiaDispatchContext);
    const [minimized, setMinimized] = useState(false);
    const [fullMap, setFullMap] = useState(false);
    const [meters, setMeters] = useState(100);
    const [wide, setWide] = useState(false);
    const [fullData, setFullData] = useState(false);
    const content = useRef<HTMLElement>(null);
    const visiblePanel = context?.visiblePanel;
    const data =
        visiblePanel === ButtonNames.TASK_PACKET_FILTER ||
        visiblePanel === ButtonNames.TASK_PACKET_PANEL;
    const selectedNode = context?.jaiaGlobal.getSelectedNode();
    const inspecting = context && context.visibleDetails !== NodeTypes.NONE;
    const waypoint = context?.jaiaGlobal.getSelectedWaypoint();
    const packet = context?.jaiaGlobal.getSelectedTaskPacket();

    const panelKey = [
        visiblePanel,
        waypoint?.missionID,
        waypoint?.waypointNum,
        packet?.botID,
        packet?.startTime,
        packet?.type,
    ].join("/");
    const previousPanel = useRef(panelKey);

    function restore() {
        setMinimized(false);
        setFullMap(false);
    }

    useLayoutEffect(() => {
        if (previousPanel.current !== panelKey && inspecting) {
            dispatch({ type: JaiaActions.CLOSED_DETAILS });
        }
        if (!data || inspecting) setFullData(false);
        previousPanel.current = panelKey;
        restore();
    }, [panelKey, inspecting, selectedNode?.id, selectedNode?.type, waypoint, dispatch]);

    useLayoutEffect(() => {
        if (inspecting && selectedNode.type === NodeTypes.BOT) content.current.scrollTop = 0;
    }, [inspecting, selectedNode?.type, selectedNode?.id]);

    function inspect(type: NodeTypes, id: number) {
        dispatch({
            type: JaiaActions.CLICKED_NODE,
            clickedNode: { type, id },
            openDetails: minimized || !inspecting,
        });
        restore();
    }

    function canLeaveSurvey() {
        return (
            visiblePanel !== ButtonNames.SURVEY_TOOL ||
            context.gridPlan.getState() === GridPlanningStates.ACCEPTING_MISSION_START_LOCATION ||
            window.confirm("Discard this survey draft?")
        );
    }

    const active = inspecting ? ButtonNames.NONE : workspaceFor(visiblePanel);
    function navigate(target: ButtonNames) {
        if (target === active) {
            setMinimized(!minimized);
            return;
        }
        if (workspaceFor(visiblePanel) !== target) {
            if (
                visiblePanel === ButtonNames.WAYPOINT_PANEL ||
                visiblePanel === ButtonNames.ZONE_VERTEX_PANEL
            ) {
                if (inspecting) dispatch({ type: JaiaActions.CLOSED_DETAILS });
                window.alert("Choose Done or Cancel in the editor before switching workspaces.");
                restore();
                return;
            }
            if (!canLeaveSurvey()) return;
            dispatch({
                type: JaiaActions.CLICKED_BUTTON,
                buttonName: target,
                buttonType: ButtonTypes.PANEL,
            });
        }
        if (inspecting) dispatch({ type: JaiaActions.CLOSED_DETAILS });
        restore();
    }

    const hubs = Array.from(context?.hubs.getHubs().values() ?? []);
    const fleet = hubs[0]?.getFleetID();
    const open = !minimized && !fullMap;
    const expanded = data && fullData && open && !inspecting;
    return (
        <div
            className="jcc-workspace"
            data-minimized={minimized}
            data-wide={wide}
            data-full-data={expanded}
            data-full-map={fullMap}
        >
            <header>
                <strong>
                    JAIA <span>Command &amp; Control</span>
                </strong>
                {fleet != null && fleet !== UNASSIGNED_ID && <b>Fleet {fleet}</b>}
                <div className="workspace-connection">
                    {hubs.length === 0
                        ? "Waiting for hub"
                        : hubs.some((hub) => hub.isCommsDropped())
                          ? "Hub link lost"
                          : "Hub connected"}
                </div>
                {open && !expanded && (
                    <button
                        className="workspace-width"
                        onClick={() => {
                            content.current.parentElement.style.removeProperty("--panel-size");
                            setWide(!wide);
                        }}
                    >
                        <Icon path={mdiDockRight} size={0.8} />
                        {wide ? "Narrow" : "Widen"}
                    </button>
                )}
                {!fullMap && (
                    <button onClick={() => setMinimized(!minimized)}>
                        <Icon path={minimized ? mdiChevronLeft : mdiChevronRight} size={0.8} />
                        {minimized ? "Restore" : "Minimize"}
                    </button>
                )}
                <button onClick={() => setFullMap(!fullMap)}>
                    <Icon path={fullMap ? mdiFullscreenExit : mdiFullscreen} size={0.85} />
                    {fullMap ? "Show controls" : "Full map"}
                </button>
            </header>
            <div className="workspace-map" hidden={expanded}>
                {map}
                <LivePaths meters={meters} />
                {context?.jaiaGlobal.getMapMode() === MapModes.RALLY && (
                    <button
                        className="cancel-rally"
                        onClick={() => navigate(ButtonNames.WORKSPACE_TOOLS)}
                    >
                        Cancel rally placement
                    </button>
                )}
            </div>
            {context && (
                <>
                    {open && !expanded && (
                        <PanelDivider panel={content} minimize={() => setMinimized(true)} />
                    )}
                    <section
                        aria-label="Fleet controls"
                        className="workspace-controls"
                        hidden={fullMap || expanded}
                    >
                        <div className="fleet-actions">
                            <MissionCommandButton action="Stop" minimized={minimized} />
                            <MissionCommandButton action="Start" minimized={minimized} />
                        </div>
                        <NodeList onSelect={inspect} />
                    </section>
                    <aside ref={content} className="workspace-content" hidden={!open}>
                        {inspecting && details}
                        <div hidden={inspecting}>
                            {active === ButtonNames.WORKSPACE_TOOLS &&
                                visiblePanel !== ButtonNames.WORKSPACE_TOOLS &&
                                visiblePanel !== ButtonNames.ZONE_VERTEX_PANEL && (
                                    <button
                                        className="back-to-tools"
                                        onClick={() =>
                                            dispatch({
                                                type: JaiaActions.CLICKED_BUTTON,
                                                buttonType: ButtonTypes.PANEL,
                                                buttonName: ButtonNames.WORKSPACE_TOOLS,
                                            })
                                        }
                                    >
                                        <Icon path={mdiChevronLeft} size={0.9} />
                                        All tools
                                    </button>
                                )}
                            {visiblePanel === ButtonNames.NONE && (
                                <FleetOverview inspect={inspect} />
                            )}
                            {data && (
                                <DataWorkspace
                                    expanded={expanded}
                                    toggle={() => setFullData(!fullData)}
                                >
                                    {panel}
                                </DataWorkspace>
                            )}
                            {visiblePanel === ButtonNames.WORKSPACE_TOOLS && <WorkspaceTools />}
                            {visiblePanel === ButtonNames.WORKSPACE_MAP && (
                                <MapWorkspace meters={meters} setMeters={setMeters} />
                            )}
                            {visiblePanel === ButtonNames.EXCLUSION_ZONES_PANEL && (
                                <button
                                    className="back-to-tools"
                                    onClick={() =>
                                        dispatch({
                                            type: JaiaActions.CLICKED_BUTTON,
                                            buttonType: ButtonTypes.PANEL,
                                            buttonName: ButtonNames.WORKSPACE_MAP,
                                        })
                                    }
                                >
                                    <Icon path={mdiChevronLeft} size={0.9} /> Back to map
                                </button>
                            )}
                            {visiblePanel === ButtonNames.PLANNER && <Planner />}
                            {visiblePanel === ButtonNames.SURVEY_TOOL && (
                                <button
                                    className="back-to-tools"
                                    onClick={() => {
                                        if (canLeaveSurvey())
                                            dispatch({
                                                type: JaiaActions.CLICKED_BUTTON,
                                                buttonType: ButtonTypes.PANEL,
                                                buttonName: ButtonNames.PLANNER,
                                            });
                                    }}
                                >
                                    <Icon path={mdiChevronLeft} size={0.9} /> Back to planner
                                </button>
                            )}
                            {!data && panel}
                        </div>
                    </aside>
                    <nav aria-label="Workspaces" hidden={fullMap}>
                        {workspaces.map(({ name, icon, panel }) => (
                            <button
                                key={name}
                                aria-expanded={open && active === panel}
                                onClick={() => navigate(panel)}
                            >
                                <Icon path={icon} size={1.1} />
                                {name}
                                {panel === ButtonNames.WORKSPACE_TOOLS && (
                                    <NotificationDot className="jaia-about-button" />
                                )}
                            </button>
                        ))}
                    </nav>
                </>
            )}
        </div>
    );
}

function FleetOverview({ inspect }: { inspect: (type: NodeTypes, id: number) => void }) {
    const { bots, hubs } = useContext(JaiaContext);
    const units = [
        ...Array.from(hubs.getHubs().values(), (hub) => ({
            type: NodeTypes.HUB,
            id: hub.getHubID(),
            status: nodeStatus(hub),
            name: `Hub ${hub.getHubID() === CLOUD_HUB_ID ? "Cloud" : hub.getHubID()}`,
        })),
        ...Array.from(bots.getBots().values(), (bot) => ({
            type: NodeTypes.BOT,
            id: bot.getBotID(),
            status: nodeStatus(bot),
            name: `Bot ${bot.getBotID()}`,
        })),
    ];
    const issues = units.filter(({ status }) => status !== "Healthy");
    return (
        <div className="workspace-fleet">
            <h2>Fleet status</h2>
            <p>
                {units.length
                    ? `${units.length - issues.length} of ${units.length} healthy`
                    : "Waiting for fleet status…"}
            </p>
            {issues.length > 0 && <h3>Needs attention</h3>}
            {issues.map(({ type, id, status, name }) => (
                <button key={name} onClick={() => inspect(type, id)}>
                    <strong>{name}</strong>
                    <span data-status={status}>{status}</span>
                    <Icon path={mdiChevronRight} size={0.9} />
                </button>
            ))}
        </div>
    );
}
