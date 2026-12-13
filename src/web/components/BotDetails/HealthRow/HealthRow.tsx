import Bot from "../../../data/bots/bot";
import Hub from "../../../data/hubs/hub";
import { HealthState } from "@proto/goby/middleware/protobuf/coroner";

import { nodeStatus } from "../../NodeList/node-status";
import "./HealthRow.less";

interface Props {
    node: Bot | Hub;
    workspace?: boolean;
}

/**
 * Creates the contents of the health accordion in the details panels
 */
export default function HealthRow(props: Props) {
    const healthState = props.node.getHealthState();
    const errors = props.node.getErrors() ?? [];
    const warnings = props.node.getWarnings() ?? [];

    /**
     * Provides the CSS class name mapping health state to color
     *
     * @returns {string} CSS class name corresponding to health state
     */
    const getHealthStateClassName = () => {
        if (props.workspace && props.node.isCommsDropped()) return "health-state-failed";
        switch (healthState) {
            case HealthState.HEALTH__OK:
                return "health-state-ok";
            case HealthState.HEALTH__DEGRADED:
                return "health-state-degraded";
            case HealthState.HEALTH__FAILED:
                return "health-state-failed";
        }
    };

    return (
        <div className="health-row">
            <p className={getHealthStateClassName()}>
                {props.workspace ? nodeStatus(props.node) : healthState}
            </p>
            {errors.map((error, index) => (
                <p className="error" key={index}>
                    {error}
                </p>
            ))}
            {warnings.map((warning, index) => (
                <p className="warning" key={index}>
                    {warning}
                </p>
            ))}
        </div>
    );
}
