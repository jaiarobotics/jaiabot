import { fireEvent, render, screen, within } from "@testing-library/react";
import { Command_CommandType } from "@proto/jaiabot/messages/jaia_dccl";
import { MissionState } from "@proto/jaiabot/messages/mission";
import { Warning } from "@proto/jaiabot/messages/health";
import { HubStatus_BotOffloadData } from "@proto/jaiabot/messages/hub";
import { JaiaContext, JaiaDispatchContext } from "../../context/JaiaContext";
import { makeMutableState } from "../../context/handlers/__tests__/handler-test-utils";
import { JaiaActions } from "../../context/jaia-actions";
import { ButtonNames, ButtonTypes } from "../../types/context-types";
import * as commands from "../../utils/commands";
import { offloadRows } from "../offload";
import OffloadWorkspace from "../OffloadWorkspace";

const state = makeMutableState();
const ready = MissionState.IN_MISSION__UNDERWAY__RECOVERY__STOPPED;
const failed = MissionState.POST_DEPLOYMENT__FAILED;
const active = MissionState.POST_DEPLOYMENT__DATA_OFFLOAD;
const stale = 100_000_000;

function bot(id: number, mission_state = ready, age = 0, warning: Warning[] = []) {
    state.bots.setBot({ bot_status: { bot_id: id, mission_state, warning }, status_age: age });
}

function hub(bot_offload?: HubStatus_BotOffloadData, hub_id = 1, age = 0) {
    state.hubs.setHub({ hub_status: { hub_id, bot_offload }, status_age: age });
}

function setup() {
    const dispatch = jest.fn();
    const view = () => (
        <JaiaContext.Provider value={{ ...state }}>
            <JaiaDispatchContext.Provider value={dispatch}>
                <OffloadWorkspace />
            </JaiaDispatchContext.Provider>
        </JaiaContext.Provider>
    );
    const { rerender } = render(view());
    return { dispatch, refresh: () => rerender(view()) };
}

function review(name: RegExp) {
    fireEvent.click(screen.getByRole("button", { name }));
    return within(screen.getByRole("dialog"));
}

beforeEach(() => {
    state.bots.getBots().clear();
    state.hubs.getHubs().clear();
    jest.spyOn(commands, "isControllingClient").mockReturnValue(true);
    jest.spyOn(commands, "sendBotCommand").mockResolvedValue({});
});
afterEach(() => jest.restoreAllMocks());

test("empty state separates transfers from downloads and links to filtered data", () => {
    const { dispatch } = setup();
    expect(screen.getByText(/No transfers reported/)).toBeVisible();
    expect(screen.getByRole("button", { name: /Offload ready bots/ })).toBeDisabled();
    expect(screen.getByLabelText("Download CTD")).toBeEnabled();
    fireEvent.click(screen.getByText("View data"));
    expect(dispatch).toHaveBeenCalledWith({
        type: JaiaActions.CLICKED_BUTTON,
        buttonName: ButtonNames.TASK_PACKET_FILTER,
        buttonType: ButtonTypes.PANEL,
    });
});

test("shows live hub order and progress even before bot telemetry arrives", () => {
    hub({ bot_id: 0, data_offload_percentage: 0, bots_pending: [4, 2] });
    hub({ bot_id: 1, data_offload_percentage: 37 }, 2);
    const { refresh } = setup();
    expect(screen.getByLabelText("Bot 0 offload")).toHaveValue(0);
    expect(screen.getByLabelText("Bot 1 offload")).toHaveValue(37);
    expect(screen.getByText("Hub 2 · Transferring")).toBeVisible();
    expect(screen.getByRole("region", { name: "Transfers" })).toHaveTextContent(
        /Bot 4.*Queued #1.*Bot 2.*Queued #2/,
    );
    hub({ bot_id: 0, data_offload_percentage: 100 });
    refresh();
    expect(screen.getByText(/Finalizing/)).toBeVisible();
    expect(screen.queryByText(/Copied/)).toBeNull();
    hub({ bot_id: 0, offload_succeeded: true });
    refresh();
    expect(screen.getByText(/Copied to hub/)).toBeVisible();
    hub();
    bot(0, MissionState.POST_DEPLOYMENT__IDLE);
    refresh();
    expect(screen.getByText("Copied to hub")).toBeVisible();
});

test("failure, processing warning and stale links do not enable unsafe retries", () => {
    hub({ bot_id: 1, offload_succeeded: false, data_offload_percentage: 100 });
    bot(1, active);
    bot(2, failed, stale);
    bot(3, MissionState.POST_DEPLOYMENT__IDLE, 0, [
        Warning.WARNING__MISSION__DATA_POST_OFFLOAD_FAILED,
    ]);
    bot(4, failed, 0, [Warning.WARNING__MISSION__DATA_PRE_OFFLOAD_FAILED]);
    const rows = offloadRows(state);
    expect(rows.get(1).detail).toMatch(/Offload failed.*Waiting/);
    expect(rows.get(2).detail).toMatch(/disconnected/);
    expect(rows.get(3).detail).toMatch(/processing failed/);
    expect([...rows.values()].filter((row) => row.action)).toEqual([
        { id: 4, group: "Needs attention", detail: "Preparation failed", action: "Retry" },
    ]);
    hub({ bot_id: 1, data_offload_percentage: 40 }, 1, stale);
    bot(5);
    expect(
        [...offloadRows(state).values()].every((row) => !row.action && row.percent === undefined),
    ).toBe(true);
});

test("fleet offload sends only reviewed ready bots and reports a partial request failure", async () => {
    hub({ bot_id: 1, bots_pending: [2] });
    for (const id of [1, 2, 3, 4, 5]) bot(id);
    bot(6, failed);
    bot(7, MissionState.IN_MISSION__UNDERWAY__MOVEMENT__TRANSIT);
    bot(8, ready, stale);
    bot(9, active);
    jest.mocked(commands.sendBotCommand).mockResolvedValueOnce({ error: { details: "No link" } });
    setup();
    const dialog = review(/Offload ready bots/);
    for (const id of [1, 2, 6, 7, 8, 9]) expect(dialog.getByLabelText(`Bot ${id}`)).toBeDisabled();
    fireEvent.click(dialog.getByLabelText("Bot 4"));
    fireEvent.click(dialog.getByText("Offload 2 bots"));
    await dialog.findByText(/Bot 5 · Request sent/);
    expect(dialog.getByText(/Bot 3 · Failed · No link/)).toBeVisible();
    expect(jest.mocked(commands.sendBotCommand).mock.calls).toEqual(
        [3, 5].map((bot_id) => [{ bot_id, type: Command_CommandType.RECOVERED }]),
    );
});

test("a failed bot retries individually and keeps its results open as progress arrives", async () => {
    hub();
    bot(1, failed);
    bot(2, failed);
    const { refresh } = setup();
    const dialog = review(/Retry Bot 2/);
    expect(commands.sendBotCommand).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "Retry Bot 2" }));
    await dialog.findByText(/Bot 2 · Request sent/);
    hub({ bot_id: 2, data_offload_percentage: 5 });
    refresh();
    expect(dialog.getByText("Done")).toBeVisible();
    expect(commands.sendBotCommand).toHaveBeenCalledTimes(1);
    expect(commands.sendBotCommand).toHaveBeenCalledWith({
        bot_id: 2,
        type: Command_CommandType.RETRY_DATA_OFFLOAD,
    });
});

test("rechecks the queue before confirming an individual offload", () => {
    hub();
    bot(1);
    const { refresh } = setup();
    const dialog = review(/Offload Bot 1/);
    hub({ bot_id: 3, bots_pending: [1] });
    refresh();
    fireEvent.click(dialog.getByRole("button", { name: "Offload Bot 1" }));
    expect(dialog.getByRole("alert")).toHaveTextContent("Nothing sent");
    expect(dialog.getByText(/Queued/)).toBeVisible();
    expect(commands.sendBotCommand).not.toHaveBeenCalled();
});

test("offload requires control before opening review", () => {
    hub();
    bot(1);
    jest.mocked(commands.isControllingClient).mockReturnValue(false);
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Offload Bot 1" }));
    expect(screen.getByText("Take Control")).toBeVisible();
    expect(commands.sendBotCommand).not.toHaveBeenCalled();
});

test("a live queue on either hub takes precedence over a conflicting failure report", () => {
    bot(1, failed);
    bot(2, failed);
    hub({ bot_id: 1, offload_succeeded: false, bots_pending: [2] });
    hub({ bot_id: 2, offload_succeeded: false, bots_pending: [1] }, 2);
    const rows = offloadRows(state);
    expect(rows.get(1)).toMatchObject({ group: "Transfers", detail: "Hub 2 · Queued #1" });
    expect(rows.get(2)).toMatchObject({ group: "Transfers", detail: "Hub 1 · Queued #1" });
    expect([...rows.values()].some((row) => row.action)).toBe(false);
});

test("loss of contact while sending skips the newly disconnected bot", async () => {
    hub();
    bot(1);
    bot(2);
    jest.mocked(commands.sendBotCommand).mockImplementationOnce(async () => {
        bot(2, ready, stale);
        return {};
    });
    setup();
    const dialog = review(/Offload ready bots/);
    fireEvent.click(dialog.getByText("Offload 2 bots"));
    await dialog.findByText(/Bot 2 · Skipped/);
    expect(commands.sendBotCommand).toHaveBeenCalledTimes(1);
});
