import { act, fireEvent, render, screen } from "@testing-library/react";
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

const START = Date.parse(RECORDING.start_time) * 1000;

// jsdom has no PointerEvent, and its stand-in would drop the pointer's position
if (!("PointerEvent" in window)) {
    (window as any).PointerEvent = class extends MouseEvent {};
}

function renderPopup(t: number, onClose = jest.fn(), onPlayhead = jest.fn()) {
    const view = render(
        <PamAudioPlotPopup
            recording={RECORDING}
            t={t}
            left={40}
            top={120}
            onClose={onClose}
            onPlayhead={onPlayhead}
        />,
    );
    const popup = screen.getByTestId("pam-audio-plot-popup");
    return { view, popup, audio: popup.querySelector("audio")!, onClose, onPlayhead };
}

describe("PamAudioPlotPopup", () => {
    beforeEach(() => {
        jest.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    });

    afterEach(() => jest.restoreAllMocks());

    test("shows the recording where the plots were clicked", () => {
        const { popup, audio } = renderPopup(START + 5e6);

        expect(popup.style.left).toBe("40px");
        expect(popup.style.top).toBe("120px");
        expect(popup.textContent).toContain("Bot 2 PAM audio");
        expect(popup.textContent).toContain("Mission: Survey A");
        expect(audio.getAttribute("src")).toBe(pamAudioDownloadURL([RECORDING.path]));
    });

    test("plays from the clicked moment, and marks it on the plots", () => {
        const { audio, onPlayhead } = renderPopup(START + 12.5e6);

        expect(audio.currentTime).toBe(12.5);
        expect(onPlayhead).toHaveBeenLastCalledWith(START + 12.5e6);
    });

    test("plays from the start on request", async () => {
        const { audio, onPlayhead } = renderPopup(START + 12.5e6);

        await userEvent.click(screen.getByText("Play from start"));
        expect(audio.currentTime).toBe(0);
        expect(HTMLMediaElement.prototype.play).toHaveBeenCalled();
        expect(onPlayhead).toHaveBeenLastCalledWith(START);
    });

    test("moves the playhead as the audio plays", () => {
        jest.useFakeTimers();
        const { audio, onPlayhead } = renderPopup(START);

        act(() => {
            audio.dispatchEvent(new Event("playing"));
            audio.currentTime = 3;
            jest.advanceTimersByTime(100);
        });
        expect(onPlayhead).toHaveBeenLastCalledWith(START + 3e6);

        act(() => {
            audio.currentTime = 4;
            audio.dispatchEvent(new Event("pause"));
            audio.currentTime = 9;
            jest.advanceTimersByTime(500);
        });
        expect(onPlayhead).toHaveBeenLastCalledWith(START + 4e6);
        jest.useRealTimers();
    });

    test("closes with its close button or the Escape key", async () => {
        const { onClose } = renderPopup(START);

        await userEvent.click(screen.getByLabelText("close-pam-audio"));
        expect(onClose).toHaveBeenCalledTimes(1);

        await userEvent.keyboard("{Escape}");
        expect(onClose).toHaveBeenCalledTimes(2);
    });

    test("stays open when the player or details are clicked", async () => {
        const { popup, audio, onClose } = renderPopup(START);

        await userEvent.click(audio);
        await userEvent.click(screen.getByText("Bot 2 PAM audio"));
        expect(popup.isConnected).toBe(true);
        expect(onClose).not.toHaveBeenCalled();
    });

    test("can be dragged by its title, but not off the left or top of the plots", () => {
        const { popup } = renderPopup(START);
        const title = screen.getByText("Bot 2 PAM audio");
        popup.parentElement!.getBoundingClientRect = () =>
            ({ left: 0, top: 0, width: 1000 }) as DOMRect;

        fireEvent.pointerDown(title, { button: 0, clientX: 100, clientY: 100 });
        fireEvent.pointerMove(document, { clientX: 130, clientY: 150 });
        expect(popup.style.left).toBe("70px");
        expect(popup.style.top).toBe("170px");

        fireEvent.pointerMove(document, { clientX: -500, clientY: -500 });
        expect(popup.style.left).toBe("0px");
        expect(popup.style.top).toBe("0px");

        fireEvent.pointerUp(document);
        fireEvent.pointerMove(document, { clientX: 200, clientY: 200 });
        expect(popup.style.left).toBe("0px");
    });

    test("stays under the mouse when the plots scroll during a drag", () => {
        const { popup } = renderPopup(START);
        let areaTop = 0;
        popup.parentElement!.getBoundingClientRect = () =>
            ({ left: 0, top: areaTop, width: 1000 }) as DOMRect;

        fireEvent.pointerDown(screen.getByText("Bot 2 PAM audio"), {
            button: 0,
            clientX: 100,
            clientY: 200,
        });

        // Scrolling down 300 px moves the plot area up under a still mouse
        areaTop = -300;
        fireEvent.scroll(document);
        expect(popup.style.top).toBe("420px");

        fireEvent.pointerMove(document, { clientX: 100, clientY: 250 });
        expect(popup.style.top).toBe("470px");
        expect(popup.style.left).toBe("40px");
        fireEvent.pointerUp(document);
    });

    test("can be dragged by touch, without the page scrolling instead", () => {
        const { popup } = renderPopup(START);
        popup.parentElement!.getBoundingClientRect = () =>
            ({ left: 0, top: 0, width: 1000 }) as DOMRect;
        const title = screen.getByText("Bot 2 PAM audio");

        fireEvent.pointerDown(title, {
            button: 0,
            pointerType: "touch",
            clientX: 100,
            clientY: 100,
        });
        fireEvent.pointerMove(document, { pointerType: "touch", clientX: 150, clientY: 140 });
        expect(popup.style.left).toBe("90px");
        expect(popup.style.top).toBe("160px");

        fireEvent.pointerCancel(document);
        fireEvent.pointerMove(document, { pointerType: "touch", clientX: 300, clientY: 300 });
        expect(popup.style.left).toBe("90px");
    });

    test("starts from the clicked moment even if Safari drops it before the audio loads", () => {
        const { audio, onPlayhead } = renderPopup(START + 12.5e6);

        audio.currentTime = 0;
        expect(onPlayhead).toHaveBeenLastCalledWith(START + 12.5e6);
        act(() => {
            audio.dispatchEvent(new Event("loadedmetadata"));
        });
        expect(audio.currentTime).toBe(12.5);
    });

    test("doesn't move the audio back once it has played", () => {
        const { audio } = renderPopup(START + 12.5e6);

        act(() => {
            audio.dispatchEvent(new Event("playing"));
            audio.currentTime = 15;
            audio.dispatchEvent(new Event("loadedmetadata"));
        });
        expect(audio.currentTime).toBe(15);
    });
});
