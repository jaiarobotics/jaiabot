import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";

import PamAudioSelector, { pamAudioDownloadURL } from "../client/src/ui/PamAudioSelector";

const RECORDINGS = [
    {
        path: "bot2/bot2_fleet1_20261215T184826Z.wav",
        bot_id: 2,
        start_time: "2026-12-15T18:48:26.413Z",
        duration: 49.04,
        size: 3065000,
        mission_name: "Survey A",
    },
    {
        path: "bot3/bot3_fleet1_20261216T120000Z.wav",
        bot_id: 3,
        start_time: "2026-12-16T12:00:00.000Z",
        duration: 600,
        size: 37500000,
    },
];

let clicked: string[];

beforeEach(() => {
    global.fetch = jest.fn().mockResolvedValue({ json: async () => RECORDINGS }) as jest.Mock;
    clicked = [];
    jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
        this: HTMLAnchorElement,
    ) {
        clicked.push(this.getAttribute("href") ?? "");
    });
});

afterEach(() => {
    jest.restoreAllMocks();
});

describe("PamAudioSelector", () => {
    test("lists the hub's recordings", async () => {
        render(<PamAudioSelector onClose={jest.fn()} />);

        expect(await screen.findByText("0:49")).toBeInTheDocument();
        expect(screen.getByRole("option", { name: "Survey A" })).toBeInTheDocument();
        expect(screen.getByText("37.5 MB")).toBeInTheDocument();
        expect(global.fetch).toHaveBeenCalledWith("/jdv/pam-audio");
    });

    test("filters by bot and mission", async () => {
        render(<PamAudioSelector onClose={jest.fn()} />);
        await screen.findByText("0:49");

        await userEvent.selectOptions(screen.getByLabelText("pam-audio-bot"), "3");
        expect(screen.queryByText("0:49")).not.toBeInTheDocument();
        expect(screen.getByText("37.5 MB")).toBeInTheDocument();

        await userEvent.selectOptions(screen.getByLabelText("pam-audio-bot"), "");
        await userEvent.selectOptions(screen.getByLabelText("pam-audio-mission"), "Survey A");
        expect(screen.queryByText("37.5 MB")).not.toBeInTheDocument();
    });

    test("downloads one recording as its WAV and several as a zip", async () => {
        render(<PamAudioSelector onClose={jest.fn()} />);
        await screen.findByText("0:49");
        const download = screen.getByRole("button", { name: "download-pam-audio" });
        expect(download).toBeDisabled();

        await userEvent.click(screen.getByLabelText(`choose-${RECORDINGS[0].path}`));
        await userEvent.click(download);
        expect(clicked).toEqual([pamAudioDownloadURL([RECORDINGS[0].path])]);

        await userEvent.click(screen.getByText("37.5 MB"));
        expect(download).toHaveTextContent("Download 2 (zip)");
        await userEvent.click(download);
        expect(clicked[1]).toBe(pamAudioDownloadURL([RECORDINGS[0].path, RECORDINGS[1].path]));
    });

    test("says when the hub has no audio", async () => {
        global.fetch = jest
            .fn()
            .mockResolvedValue({ json: async (): Promise<unknown[]> => [] }) as jest.Mock;

        render(<PamAudioSelector onClose={jest.fn()} />);

        expect(await screen.findByText("No PAM audio on the hub")).toBeInTheDocument();
    });
});

test("download URL lists the recordings", () => {
    expect(pamAudioDownloadURL(["bot2/a.wav", "bot3/b.wav"])).toBe(
        "/jdv/pam-audio/download?files=bot2%2Fa.wav%2Cbot3%2Fb.wav",
    );
});
