import React, { useContext, useLayoutEffect, useRef } from "react";
import { JaiaActions } from "../../context/jaia-actions";
import { JaiaContext, JaiaDispatchContext } from "../../context/JaiaContext";
import { JaiaContextType, JaiaAction } from "../../types/context-types";

import { NodeTypes } from "../../types/jaia-system-types";
import { botActivity, nodeStatus, healthLabels } from "./node-status";
import { CLOUD_HUB_ID } from "../../utils/constants";
import Bot from "../../data/bots/bot";
import Hub from "../../data/hubs/hub";
import "./NodeList.less";

function batteryPercent(bot: Bot) {
    const value = bot.getBatteryPercent();
    if (!bot.isCommsDropped() && Number.isFinite(value) && value >= 0 && value <= 100)
        return `${Math.floor(value)}%`;
}

export default function NodeList({
    onSelect,
}: {
    onSelect?: (type: NodeTypes, id: number) => void;
}) {
    const jaiaContext: JaiaContextType = useContext(JaiaContext);
    const JaiaDispatch: React.Dispatch<JaiaAction> = useContext(JaiaDispatchContext);

    const list = useRef<HTMLDivElement>(null);
    const selected = jaiaContext?.jaiaGlobal.getSelectedNode();
    const workspace = !!onSelect;
    useLayoutEffect(() => {
        if (workspace)
            list.current?.querySelector(".selected")?.scrollIntoView?.({ block: "nearest" });
    }, [workspace, selected?.type, selected?.id]);

    if (jaiaContext === null) {
        return <div></div>;
    }

    const hubs = Array.from(jaiaContext.hubs.getHubs().values());
    const bots = Array.from(jaiaContext.bots.getBots().values());

    /**
     * Dispatches the CLICKED_NODE action to JaiaContext for further handling
     *
     * @param {NodeTypes} nodeType Indicates Bot or Hub
     * @param {number} nodeID Provides Bot or Hub ID
     * @returns {void}
     */
    const handleClick = (nodeType: NodeTypes, nodeID: number) => {
        if (onSelect) return onSelect(nodeType, nodeID);
        JaiaDispatch({
            type: JaiaActions.CLICKED_NODE,
            clickedNode: { type: nodeType, id: nodeID },
        });
    };

    function nodeButton(type: NodeTypes, id: number, node: Bot | Hub) {
        const active =
            selected.type === type &&
            selected.id === id &&
            (!workspace || jaiaContext.visibleDetails === type);
        const shape = type === NodeTypes.BOT ? "bot-item" : "hub-item";
        const level = healthLabels[node.getHealthState()]?.level ?? "Unknown";
        return {
            "aria-pressed": active,
            onClick: () => handleClick(type, id),
            className: `node-item ${shape} faultLevel${level} ${active ? "selected" : ""} ${node.isCommsDropped() ? "disconnected" : ""}`,
        };
    }

    if (!hubs.length && !bots.length) return null;
    return (
        <div ref={list} id="nodeList" data-testid="nodeList">
            {hubs.map((hub) => (
                <button
                    aria-label={`Hub ${hub.getHubID() === CLOUD_HUB_ID ? "Cloud" : hub.getHubID()}`}
                    title={onSelect ? nodeStatus(hub) : undefined}
                    key={`hub-${hub.getHubID()}`}
                    {...nodeButton(NodeTypes.HUB, hub.getHubID(), hub)}
                >
                    <span className="hub-label">
                        <span className="hub-text">HUB</span>
                        <span className="hub-number">
                            {hub.getHubID() === CLOUD_HUB_ID ? "Cloud" : hub.getHubID()}
                        </span>
                    </span>
                </button>
            ))}
            {bots.map((bot) => {
                const id = bot.getBotID();
                const charge = workspace ? batteryPercent(bot) : undefined;
                const activity = workspace ? botActivity(bot) : undefined;
                return (
                    <button
                        key={`bot-${id}`}
                        aria-label={`Bot ${id}`}
                        {...nodeButton(NodeTypes.BOT, id, bot)}
                        title={
                            workspace
                                ? `${nodeStatus(bot)} · ${activity} · Battery ${charge ?? "unavailable"}`
                                : undefined
                        }
                    >
                        {id}
                        {charge && (
                            <span className="node-battery" aria-hidden="true">
                                {charge}
                            </span>
                        )}
                        {activity && <span className="node-activity">{activity}</span>}
                    </button>
                );
            })}
        </div>
    );
}
