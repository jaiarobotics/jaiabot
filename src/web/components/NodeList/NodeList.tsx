import React, { useContext, useLayoutEffect, useRef } from "react";
import { JaiaActions } from "../../context/jaia-actions";
import { JaiaContext, JaiaDispatchContext } from "../../context/JaiaContext";
import { JaiaContextType, JaiaAction } from "../../types/context-types";

import { NodeTypes } from "../../types/jaia-system-types";
import { nodeStatus, healthLabels } from "./node-status";
import { CLOUD_HUB_ID } from "../../utils/constants";
import Bot from "../../data/bots/bot";
import Hub from "../../data/hubs/hub";
import "./NodeList.less";

export default function NodeList({
    onSelect,
}: {
    onSelect?: (type: NodeTypes, id: number) => void;
}) {
    const jaiaContext: JaiaContextType = useContext(JaiaContext);
    const JaiaDispatch: React.Dispatch<JaiaAction> = useContext(JaiaDispatchContext);

    const list = useRef<HTMLDivElement>(null);
    const selected = jaiaContext?.jaiaGlobal.getSelectedNode();
    useLayoutEffect(() => {
        if (onSelect)
            list.current
                ?.querySelector(".selected")
                ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }, [selected?.type, selected?.id]);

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
        const active = selected.type === type && selected.id === id;
        const shape = type === NodeTypes.BOT ? "bot-item" : "hub-item";
        const level = healthLabels[node.getHealthState()]?.level ?? "Unknown";
        return {
            title: onSelect ? nodeStatus(node) : undefined,
            "aria-pressed": active,
            onClick: () => handleClick(type, id),
            className: `node-item ${shape} faultLevel${level} ${active ? "selected" : ""} ${node.isCommsDropped() ? "disconnected" : ""}`,
        };
    }

    if (hubs.length === 0 && bots.length === 0) {
        return;
    }

    return (
        <div ref={list} id="nodeList" data-testid="nodeList">
            {hubs.map((hub) => (
                <button
                    aria-label={`Hub ${hub.getHubID() === CLOUD_HUB_ID ? "Cloud" : hub.getHubID()}`}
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
            {bots.map((bot) => (
                <button
                    aria-label={`Bot ${bot.getBotID()}`}
                    key={`bot-${bot.getBotID()}`}
                    {...nodeButton(NodeTypes.BOT, bot.getBotID(), bot)}
                >
                    {bot.getBotID()}
                </button>
            ))}
        </div>
    );
}
