import { render, screen } from "@testing-library/react";

import HealthRow from "../HealthRow";

import { bots } from "../../../../data/bots/bots";
import { hubs } from "../../../../data/hubs/hubs";
import { jaiaGlobal } from "../../../../data/jaia_global/jaia-global";

import { HealthState } from "@proto/goby/middleware/protobuf/coroner";
import { Error, Warning } from "@proto/jaiabot/messages/health";
import { NodeTypes } from "../../../../types/jaia-system-types";
import { PortalBotStatus, PortalHubStatus } from "@proto/jaiabot/messages/rest_api";
import { UNASSIGNED_ID } from "../../../../utils/constants";

const botStatusMock1: PortalBotStatus = {
    bot_status: {
        bot_id: 1,
        health_state: HealthState.HEALTH__OK,
    },
};

const botStatusMock2: PortalBotStatus = {
    bot_status: {
        bot_id: 2,
        health_state: HealthState.HEALTH__DEGRADED,
        warning: [Warning.WARNING__MISSION__DATA__GPS_FIX_DEGRADED],
    },
};

const botStatusMock3: PortalBotStatus = {
    bot_status: {
        bot_id: 3,
        health_state: HealthState.HEALTH__FAILED,
        error: [Error.ERROR__VEHICLE__CRITICALLY_LOW_BATTERY, Error.ERROR__FAILED__JAIABOT_HEALTH],
        warning: [Warning.WARNING__MISSION__DATA_OFFLOAD_FAILED],
    },
};

const hubStatusMock1: PortalHubStatus = {
    hub_status: {
        hub_id: 1,
        health_state: HealthState.HEALTH__OK,
    },
    status_age: 0,
};

bots.setBot(botStatusMock1);
bots.setBot(botStatusMock2);
bots.setBot(botStatusMock3);
hubs.setHub(hubStatusMock1);

test("Render HealthRow for Bot with HEALTH__OK", () => {
    render(<HealthRow node={bots.getBot(1)} />);

    expect(screen.getByText("HEALTH__OK")).toBeInTheDocument();
});

test("Render HealthRow for Bot with HEALTH__DEGRADED", () => {
    render(<HealthRow node={bots.getBot(2)} />);

    expect(screen.getByText("HEALTH__DEGRADED")).toBeInTheDocument();
    expect(screen.getByText("WARNING__MISSION__DATA__GPS_FIX_DEGRADED")).toBeInTheDocument();
});

test("Render HealthRow for Bot with HEALTH__FAILED", () => {
    render(<HealthRow node={bots.getBot(3)} />);

    expect(screen.getByText("HEALTH__FAILED")).toBeInTheDocument();
    expect(screen.getByText("ERROR__VEHICLE__CRITICALLY_LOW_BATTERY")).toBeInTheDocument();
    expect(screen.getByText("ERROR__FAILED__JAIABOT_HEALTH")).toBeInTheDocument();
    expect(screen.getByText("WARNING__MISSION__DATA_OFFLOAD_FAILED")).toBeInTheDocument();
});

test("Render HealthRow for Hub with HEALTH__OK when no node is selected", () => {
    jaiaGlobal.setSelectedNode({ type: NodeTypes.NONE, id: UNASSIGNED_ID });

    render(<HealthRow node={hubs.getHub(1)} />);

    expect(screen.getByText("HEALTH__OK")).toBeInTheDocument();
    expect(screen.queryByText("HEALTH__DEGRADED")).not.toBeInTheDocument();
});
