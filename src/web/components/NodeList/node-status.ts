import { HealthState } from "@proto/goby/middleware/protobuf/coroner";
import Bot from "../../data/bots/bot";
import Hub from "../../data/hubs/hub";

export const healthLabels = {
    [HealthState.HEALTH__OK]: { label: "Healthy", level: 0 },
    [HealthState.HEALTH__DEGRADED]: { label: "Degraded", level: 1 },
    [HealthState.HEALTH__FAILED]: { label: "Failed", level: 2 },
};

export function nodeStatus(node: Bot | Hub) {
    if (node.isCommsDropped()) return "Disconnected";
    return healthLabels[node.getHealthState()]?.label ?? "Unknown";
}
