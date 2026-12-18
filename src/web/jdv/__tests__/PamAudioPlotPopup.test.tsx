import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import React from "react";

import PamAudioPlotPopup from "../client/src/ui/PamAudioPlotPopup";
import { pamAudioDownloadURL } from "../client/src/ui/PamAudioSelector";

const RECORDING = {
    path: "bot2/bot2_fleet1_20261215T184826Z.wav",
    bot_id: 2,
    start_time: "2026-12-15T18:48:26.000Z",
    duration: 20,
    size: 1250044,
    mission_name: "Survey A",
};

describe("PamAudioPlotPopup", () => {
    test("plays the recording from its start where the plots were clicked", () => {
        render(<PamAudioPlotPopup recording={RECORDING} left={40} top={120} onClose={jest.fn()} />);

        const popup = screen.getByTestId("pam-audio-plot-popup");
        expect(popup.style.left).toBe("40px");
        expect(popup.style.top).toBe("120px");
        expect(popup.textContent).toContain("Bot 2 PAM audio");
        expect(popup.textContent).toContain("Mission: Survey A");

        const audio = popup.querySelector("audio");
        expect(audio?.getAttribute("src")).toBe(pamAudioDownloadURL([RECORDING.path]));
        expect(audio?.currentTime).toBe(0);
    });

    test("closes when clicked, but not when the player or download link is", async () => {
        const onClose = jest.fn();
        render(<PamAudioPlotPopup recording={RECORDING} left={0} top={0} onClose={onClose} />);
        const popup = screen.getByTestId("pam-audio-plot-popup");

        await userEvent.click(popup.querySelector("audio")!);
        popup
            .querySelector("a")!
            .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
        expect(onClose).not.toHaveBeenCalled();

        await userEvent.click(screen.getByText("Bot 2 PAM audio"));
        expect(onClose).toHaveBeenCalledTimes(1);
    });
});
