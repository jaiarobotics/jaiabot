import { act, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";

import PamAudio, { TRANSFER_POLL_MS, formatDuration, formatSize } from "../PamAudio";
import { bots } from "../../../../data/bots/bots";
import { BotType } from "@proto/jaiabot/messages/node";
import {
    PamAudioQuery_Action,
    PamAudioRecording_State,
    PamAudioTransfer_State,
} from "@proto/jaiabot/messages/rest_api";

jest.mock("../../../../utils/jaia-rest-api", () => ({
    ...jest.requireActual("../../../../utils/jaia-rest-api"),
    jaia_rest_api: { request: jest.fn() },
}));

import { jaia_rest_api } from "../../../../utils/jaia-rest-api";
import { getNotifications } from "../../../../utils/notifications";

const mockRequest = jaia_rest_api.request as jest.Mock;

const RECORDINGS = [
    {
        audio_file: "bot2_fleet1_20261215T184826Z.wav",
        state: PamAudioRecording_State.ON_BOT,
        start_time: "1797360506413000",
        duration: 49.04,
        size: "3065000",
        mission_name: "Survey A",
    },
    {
        audio_file: "bot2_fleet1_20261215T190000Z.wav",
        state: PamAudioRecording_State.ON_HUB,
        size: "1000",
    },
    {
        audio_file: "bot2_fleet1_20261215T191000Z.wav",
        state: PamAudioRecording_State.RECORDING,
        size: "1000",
    },
];

function addBot(botID: number, botType: BotType) {
    bots.setBot({ bot_status: { bot_id: botID, bot_type: botType } } as never);
}

beforeEach(() => {
    bots.getBots().clear();
    jest.clearAllMocks();
});

describe("PamAudio", () => {
    test("shows nothing without a PAM bot", () => {
        addBot(1, BotType.HYDRO);

        const { container } = render(<PamAudio />);

        expect(container).toBeEmptyDOMElement();
    });

    test("lists the bot's recordings as it opens and lets only those on the bot be chosen", async () => {
        addBot(1, BotType.HYDRO);
        addBot(2, BotType.PAM);
        mockRequest.mockResolvedValue({ pam_audio: { recordings: RECORDINGS } });

        render(<PamAudio />);

        expect(mockRequest).toHaveBeenCalledWith({
            target: { bots: [2] },
            pam_audio: { action: PamAudioQuery_Action.LIST, bot_id: 2, audio_file: [] },
        });
        expect(await screen.findByText("Survey A")).toBeInTheDocument();
        expect(screen.getByText("0:49")).toBeInTheDocument();
        expect(screen.getByText("3.1 MB")).toBeInTheDocument();
        expect(screen.getByLabelText(`choose-${RECORDINGS[0].audio_file}`)).toBeEnabled();
        expect(screen.getByLabelText(`choose-${RECORDINGS[1].audio_file}`)).toBeDisabled();
        expect(screen.getByLabelText(`choose-${RECORDINGS[2].audio_file}`)).toBeDisabled();
        expect(screen.queryByRole("option", { name: "Bot 1" })).not.toBeInTheDocument();
    });

    test("refreshes the list on request", async () => {
        addBot(2, BotType.PAM);
        mockRequest.mockResolvedValue({ pam_audio: { recordings: RECORDINGS } });

        render(<PamAudio />);
        await screen.findByText("Survey A");
        await userEvent.click(screen.getByRole("button", { name: "refresh-pam-audio" }));

        await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(2));
        expect(mockRequest).toHaveBeenLastCalledWith({
            target: { bots: [2] },
            pam_audio: { action: PamAudioQuery_Action.LIST, bot_id: 2, audio_file: [] },
        });
    });

    test("copies the chosen recordings and follows the copy until it finishes", async () => {
        jest.useFakeTimers();
        const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
        addBot(2, BotType.PAM);
        const transfer = {
            bot_id: 2,
            audio_file: [RECORDINGS[0].audio_file],
            state: PamAudioTransfer_State.IN_PROGRESS,
            percentage: 40,
        };
        mockRequest
            .mockResolvedValueOnce({ pam_audio: { recordings: RECORDINGS } })
            .mockResolvedValueOnce({ pam_audio: { recordings: [], transfer } })
            .mockResolvedValueOnce({
                pam_audio: {
                    recordings: [],
                    transfer: {
                        ...transfer,
                        state: PamAudioTransfer_State.SUCCEEDED,
                        percentage: 100,
                    },
                },
            })
            .mockResolvedValue({ pam_audio: { recordings: [] } });

        render(<PamAudio />);
        await user.click(await screen.findByLabelText(`choose-${RECORDINGS[0].audio_file}`));
        await user.click(screen.getByRole("button", { name: "copy-pam-audio" }));

        expect(mockRequest).toHaveBeenLastCalledWith({
            target: { bots: [2] },
            pam_audio: {
                action: PamAudioQuery_Action.DOWNLOAD,
                bot_id: 2,
                audio_file: [RECORDINGS[0].audio_file],
            },
        });
        expect(await screen.findByText(/Copying 1 recording\(s\): 40%/)).toBeInTheDocument();

        await act(async () => {
            jest.advanceTimersByTime(TRANSFER_POLL_MS);
        });

        await waitFor(() =>
            expect(mockRequest).toHaveBeenCalledWith({
                target: { bots: [2] },
                pam_audio: {
                    action: PamAudioQuery_Action.TRANSFER_STATUS,
                    bot_id: 2,
                    audio_file: [],
                },
            }),
        );
        await waitFor(() => expect(screen.queryByText(/Copying/)).not.toBeInTheDocument());
        jest.useRealTimers();
    });

    test("shows why a copy failed, as the hub explains it", async () => {
        jest.useFakeTimers();
        const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
        addBot(2, BotType.PAM);
        const reason =
            "Lost the connection to Bot 2 during the copy. Nothing was moved off the bot; try again.";
        const transfer = {
            bot_id: 2,
            audio_file: [RECORDINGS[0].audio_file],
            state: PamAudioTransfer_State.IN_PROGRESS,
            percentage: 22,
        };
        mockRequest
            .mockResolvedValueOnce({ pam_audio: { recordings: RECORDINGS } })
            .mockResolvedValueOnce({ pam_audio: { recordings: [], transfer } })
            .mockResolvedValueOnce({
                pam_audio: {
                    recordings: [],
                    transfer: { ...transfer, state: PamAudioTransfer_State.FAILED, error: reason },
                },
            })
            .mockResolvedValue({ pam_audio: { recordings: RECORDINGS } });

        render(<PamAudio />);
        await user.click(await screen.findByLabelText(`choose-${RECORDINGS[0].audio_file}`));
        await user.click(screen.getByRole("button", { name: "copy-pam-audio" }));
        expect(await screen.findByText(/Copying 1 recording\(s\): 22%/)).toBeInTheDocument();
        await act(async () => {
            jest.advanceTimersByTime(TRANSFER_POLL_MS);
        });

        await waitFor(() => expect(getNotifications().map((n) => n.message)).toContain(reason));
        jest.useRealTimers();
    });
});

describe("formatting", () => {
    test("durations", () => {
        expect(formatDuration(49.04)).toBe("0:49");
        expect(formatDuration(3725)).toBe("1:02:05");
        expect(formatDuration(undefined)).toBe("");
    });

    test("sizes", () => {
        expect(formatSize("3065000")).toBe("3.1 MB");
        expect(formatSize(2.5e9)).toBe("2.5 GB");
    });
});
