import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";

import SystemButton from "../SystemButton";

import { bots } from "../../../../data/bots/bots";
import { jaia_rest_api } from "../../../../utils/jaia-rest-api";
import { PortalBotStatus } from "@proto/jaiabot/messages/rest_api";
import { MissionState } from "@proto/jaiabot/messages/mission";
import { Warning } from "@proto/jaiabot/messages/health";
import { SystemButtonTypes } from "../../../../types/jaia-system-types";

jest.spyOn(jaia_rest_api, "request").mockResolvedValue({
    command_result: { command_sent: true },
});

// Place user in control by default
jest.mock("../../../../utils/commands", () => {
    const originalModule = jest.requireActual("../../../../utils/commands");
    return {
        ...originalModule,
        isControllingClient: jest.fn(() => true),
    };
});

const mockBotStatus1: PortalBotStatus = {
    bot_status: {
        bot_id: 1,
        mission_state: MissionState.IN_MISSION__UNDERWAY__RECOVERY__STOPPED,
    },
};

const mockBotStatus2: PortalBotStatus = {
    bot_status: {
        bot_id: 2,
        mission_state: MissionState.IN_MISSION__UNDERWAY__MOVEMENT__TRANSIT,
    },
};

bots.setBot(mockBotStatus1);
bots.setBot(mockBotStatus2);

interface TestParams {
    type: SystemButtonTypes;
    ariaLabel: string;
    buttonText: string;
}

const testCases: TestParams[] = [
    {
        type: SystemButtonTypes.SHUTDOWN,
        ariaLabel: "shutdown-individual-bot",
        buttonText: "Shutdown",
    },
    { type: SystemButtonTypes.REBOOT, ariaLabel: "reboot-individual-bot", buttonText: "Reboot" },
    {
        type: SystemButtonTypes.RESTART_SERVICES,
        ariaLabel: "restart-services-individual-bot",
        buttonText: "Restart Services",
    },
];

test.each(testCases)(
    "Click system button in enabled state",
    async ({ type, ariaLabel, buttonText }) => {
        render(<SystemButton node={bots.getBot(1)} type={type} />);
        const button = screen.getByLabelText(ariaLabel);
        await userEvent.click(button);
        expect(screen.getByText("Confirm"));
        expect(screen.getByText("Cancel"));
        expect(screen.getAllByText(buttonText));
    },
);

test.each(testCases)("Click system button in enabled state", async ({ type, ariaLabel }) => {
    render(<SystemButton node={bots.getBot(2)} type={type} />);
    const button = screen.getByLabelText(ariaLabel);
    await userEvent.click(button);
    expect(screen.getByText("Alert"));
    expect(screen.getByText("Close"));
});

test.each(testCases)("Click the Cancel button", async ({ type, ariaLabel }) => {
    render(<SystemButton node={bots.getBot(1)} type={type} />);
    const button = screen.getByLabelText(ariaLabel);
    await userEvent.click(button);
    const cancelButton = screen.getByText("Cancel");
    await userEvent.click(cancelButton);
    expect(screen.queryByText("Confirm")).toBeNull();
});

test.each(testCases)("Click the confirm button", async ({ type, ariaLabel, buttonText }) => {
    render(<SystemButton node={bots.getBot(1)} type={type} />);
    const button = screen.getByLabelText(ariaLabel);
    await userEvent.click(button);
    // getAllByText captures tooltip and button
    const confirmButton = screen.getAllByText(buttonText)[1];
    await userEvent.click(confirmButton);
    expect(screen.queryByText("Confirm")).toBeNull();
});

test.each(testCases)("Click the Close button", async ({ type, ariaLabel }) => {
    render(<SystemButton node={bots.getBot(2)} type={type} />);
    const button = screen.getByLabelText(ariaLabel);
    await userEvent.click(button);
    const closeButton = screen.getByText("Close");
    await userEvent.click(closeButton);
    expect(screen.queryByText("Alert")).toBeNull();
});

describe("shutting down a Bot that still holds mission data", () => {
    const stoppedMessage = "Mission data has not been offloaded from the Bot.";
    const offloadFailedMessage = "A data offload failed, so mission data is still on the Bot.";

    test("warns in the confirm dialog and still lets the operator shut down", async () => {
        render(<SystemButton node={bots.getBot(1)} type={SystemButtonTypes.SHUTDOWN} />);
        await userEvent.click(screen.getByLabelText("shutdown-individual-bot"));

        expect(screen.getByText("Confirm")).toBeInTheDocument();
        expect(screen.getByText(stoppedMessage)).toBeInTheDocument();

        const request = jest.mocked(jaia_rest_api.request);
        request.mockClear();
        await userEvent.click(screen.getAllByText("Shutdown")[1]);
        expect(request).toHaveBeenCalledTimes(1);
    });

    test("names a failed offload", async () => {
        bots.setBot({
            bot_status: {
                bot_id: 3,
                mission_state: MissionState.POST_DEPLOYMENT__IDLE,
                warning: [Warning.WARNING__MISSION__DATA_OFFLOAD_FAILED],
            },
        });
        render(<SystemButton node={bots.getBot(3)} type={SystemButtonTypes.SHUTDOWN} />);
        await userEvent.click(screen.getByLabelText("shutdown-individual-bot"));

        expect(screen.getByText(offloadFailedMessage)).toBeInTheDocument();
    });

    test("does not warn once the data is offloaded", async () => {
        bots.setBot({
            bot_status: { bot_id: 4, mission_state: MissionState.POST_DEPLOYMENT__IDLE },
        });
        render(<SystemButton node={bots.getBot(4)} type={SystemButtonTypes.SHUTDOWN} />);
        await userEvent.click(screen.getByLabelText("shutdown-individual-bot"));

        expect(screen.getByText("Confirm")).toBeInTheDocument();
        expect(screen.queryByText(stoppedMessage)).toBeNull();
        expect(screen.queryByText(offloadFailedMessage)).toBeNull();
    });

    test("does not warn before a reboot", async () => {
        render(<SystemButton node={bots.getBot(1)} type={SystemButtonTypes.REBOOT} />);
        await userEvent.click(screen.getByLabelText("reboot-individual-bot"));

        expect(screen.getByText("Confirm")).toBeInTheDocument();
        expect(screen.queryByText(stoppedMessage)).toBeNull();
    });
});
