import { fireEvent, render, screen, within } from "@testing-library/react";
import { Command_CommandType } from "@proto/jaiabot/messages/jaia_dccl";
import { MissionState } from "@proto/jaiabot/messages/mission";
import { JaiaContext, JaiaDispatchContext } from "../../context/JaiaContext";
import { JaiaActions } from "../../context/jaia-actions";
import {
    makeMutableState,
    resetHandlerSingletons,
    squareZone,
} from "../../context/handlers/__tests__/handler-test-utils";
import Mission from "../../data/mission_set/mission";
import * as commands from "../../utils/commands";
import MissionCommandButton from "../MissionCommandButton";
import { MissionAction } from "../mission-command";

const state = makeMutableState();
const running = MissionState.IN_MISSION__UNDERWAY__MOVEMENT__TRANSIT;
const ready = MissionState.PRE_DEPLOYMENT__WAIT_FOR_MISSION_PLAN;
const dispatch = jest.fn();

beforeEach(() => {
    resetHandlerSingletons();
    state.missionSetHidden = false;
    state.bots.getBots().clear();
    dispatch.mockClear();
    jest.spyOn(commands, "isControllingClient").mockReturnValue(true);
    jest.spyOn(commands, "sendBotCommand").mockResolvedValue({});
});

afterEach(() => {
    jest.restoreAllMocks();
});

function bot(id: number, missionState = running, battery = 85, age = 100_000) {
    state.bots.setBot({
        bot_status: { bot_id: id, mission_state: missionState, battery_percent: battery },
        status_age: age,
    });
}

function assign(id: number) {
    const mission = new Mission();
    mission.addWaypoint({ lat: 41, lon: -71 });
    mission.addWaypoint({ lat: 41.01, lon: -71 });
    state.missionsManager.assign(id, state.missionSet.addMission(mission));
    return mission;
}

function open(action: MissionAction, botID?: number) {
    render(
        <JaiaContext.Provider value={state}>
            <JaiaDispatchContext.Provider value={dispatch}>
                <MissionCommandButton action={action} botID={botID} />
            </JaiaDispatchContext.Provider>
        </JaiaContext.Provider>,
    );
    fireEvent.click(screen.getByRole("button"));
    return within(screen.getByRole("dialog"));
}

test("selecting a subset sends only those commands and reports each result", async () => {
    bot(1);
    bot(2);
    bot(3);
    bot(4, ready);
    jest.mocked(commands.sendBotCommand).mockResolvedValueOnce({ error: { details: "No hub" } });
    const review = open("Stop");
    expect(review.getByLabelText("Bot 4")).toBeDisabled();
    fireEvent.click(review.getByText("Clear all"));
    expect(review.getByText("Stop 0 bots")).toBeDisabled();
    fireEvent.click(review.getByText("Select all eligible"));
    fireEvent.click(review.getByLabelText("Bot 2"));
    fireEvent.click(review.getByText("Stop 2 bots"));
    await review.findByText("Bot 3 · Command sent");
    expect(review.getByText(/Bot 1 · Failed/)).toBeVisible();
    expect(jest.mocked(commands.sendBotCommand).mock.calls).toEqual([
        [{ bot_id: 1, type: Command_CommandType.STOP }],
        [{ bot_id: 3, type: Command_CommandType.STOP }],
    ]);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith({
        type: JaiaActions.SENT_COMMAND,
        command: { bot_id: 3, type: Command_CommandType.STOP },
    });
});

test("an individual start directs an idle bot to its own activation command", () => {
    bot(1, MissionState.PRE_DEPLOYMENT__IDLE);
    const review = open("Start", 1);
    expect(review.getByText(/Commands and select.*System Check/)).toBeVisible();
    expect(review.queryByText(/Activate all bots/)).toBeNull();
    expect(review.getByText("Start 0 bots")).toBeDisabled();
});

test("fleet starts skip unassigned, empty, disconnected and low battery bots including zero percent", async () => {
    for (const id of [1, 2, 3, 4, 5]) bot(id, ready);
    const mission = assign(1);
    assign(2);
    bot(2, ready, 0);
    bot(6, MissionState.PRE_DEPLOYMENT__IDLE);
    bot(3, ready, 90, 100_000_000);
    state.missionsManager.assign(4, state.missionSet.addMission(new Mission()));
    const review = open("Start");
    for (const id of [2, 3, 4, 5, 6]) expect(review.getByLabelText(`Bot ${id}`)).toBeDisabled();
    for (const reason of [
        /Needs activation/,
        /Tools → Activate all bots/,
        /Battery below/,
        /No contact/,
        /has no waypoints/,
        /No mission assigned/,
    ]) {
        expect(review.getByText(reason)).toBeVisible();
    }
    fireEvent.click(review.getByText("Start Bot 1"));
    await review.findByText("Bot 1 · Command sent");
    expect(commands.sendBotCommand).toHaveBeenCalledTimes(1);
    expect(commands.sendBotCommand).toHaveBeenCalledWith({
        bot_id: 1,
        type: Command_CommandType.MISSION_PLAN,
        plan: mission.packageMissionForHub(state.missionSet.getName()),
    });
});

test("Start reviews the active set and sends an independent speed for each bot", async () => {
    state.missionSet.setName("Harbor");
    for (const id of [1, 3]) {
        bot(id, ready);
        const mission = assign(id);
        mission.setTransitSpeed(id);
        mission.setStationkeepSpeed(id);
    }
    const review = open("Start");
    expect(review.getByText("Active set · Harbor")).toBeVisible();
    fireEvent.click(review.getByText("Start 2 bots"));
    await review.findByText("Bot 3 · Command sent");
    expect(
        jest
            .mocked(commands.sendBotCommand)
            .mock.calls.map(([cmd]) => [cmd.bot_id, cmd.plan.speeds]),
    ).toEqual([
        [1, { transit: 1, stationkeep_outer: 1 }],
        [3, { transit: 3, stationkeep_outer: 3 }],
    ]);
});

test("a low battery override only applies to the one bot under review", async () => {
    bot(1, ready);
    bot(2, ready, 10);
    assign(1);
    assign(2);
    const review = open("Start", 2);
    expect(review.queryByRole("checkbox")).toBeNull();
    expect(review.getByText(/Battery below/)).toBeVisible();
    fireEvent.click(review.getByText("Override & start Bot 2"));
    await review.findByText("Bot 2 · Command sent");
    expect(commands.sendBotCommand).toHaveBeenCalledTimes(1);
    expect(commands.sendBotCommand).toHaveBeenCalledWith(expect.objectContaining({ bot_id: 2 }));
});

test("loss of control before confirmation blocks the entire batch", () => {
    bot(1);
    bot(2);
    const review = open("Stop");
    jest.mocked(commands.isControllingClient).mockReturnValue(false);
    fireEvent.click(review.getByText("Stop 2 bots"));
    expect(commands.sendBotCommand).not.toHaveBeenCalled();
});

test("loss of control after one request prevents sending the rest", async () => {
    bot(1);
    bot(2);
    jest.mocked(commands.sendBotCommand).mockImplementationOnce(async () => {
        jest.mocked(commands.isControllingClient).mockReturnValue(false);
        return {};
    });
    const review = open("Stop");
    fireEvent.click(review.getByText("Stop 2 bots"));
    await review.findByText(/Bot 2 · Skipped/);
    expect(commands.sendBotCommand).toHaveBeenCalledTimes(1);
});

test("a change to a waypoint or to zone warnings requires a fresh confirmation", async () => {
    bot(1, ready);
    const mission = assign(1);
    const review = open("Start");
    mission.getWaypoint(1).getLocation().lat = 41.001;
    fireEvent.click(review.getByText("Start Bot 1"));
    expect(review.getByRole("alert")).toHaveTextContent("Nothing sent");
    state.exclusionZoneSet.addZone(squareZone(41.005, -71));
    fireEvent.click(review.getByText("Start Bot 1"));
    expect(review.getByText(/route crosses an exclusion zone/)).toBeVisible();
    expect(commands.sendBotCommand).not.toHaveBeenCalled();
    fireEvent.click(review.getByText("Start Bot 1"));
    await review.findByText("Bot 1 · Command sent");
});

test("review refresh never adds a newly eligible bot to the selection", () => {
    bot(1);
    bot(2, ready);
    const review = open("Stop");
    bot(1, ready);
    bot(2);
    fireEvent.click(review.getByText("Stop Bot 1"));
    expect(review.getByLabelText("Bot 1")).toBeDisabled();
    expect(review.getByLabelText("Bot 2")).not.toBeChecked();
    expect(commands.sendBotCommand).not.toHaveBeenCalled();
});

test("an individual stop with stale comms warns and cancel preserves editor state", () => {
    bot(1, running, 60, 100_000_000);
    const review = open("Stop", 1);
    expect(review.getByText(/Delivery is uncertain/)).toBeVisible();
    expect(review.getByRole("button", { name: "Stop Bot 1" })).toBeEnabled();
    fireEvent.click(review.getByText("Cancel"));
    expect(dispatch).not.toHaveBeenCalled();
    expect(commands.sendBotCommand).not.toHaveBeenCalled();
});

test("a fresh status age of zero restores a disconnected bot to the fleet review", () => {
    bot(1, running, 80, 100_000_000);
    bot(1, running, 80, 0);
    expect(open("Stop").getByLabelText("Bot 1")).toBeChecked();
});

test("changes while sending skip stale targets and keep the remaining selection", async () => {
    bot(1);
    bot(2);
    bot(3);
    jest.mocked(commands.sendBotCommand).mockImplementationOnce(async () => {
        bot(2, ready);
        return {};
    });
    const review = open("Stop");
    fireEvent.click(review.getByText("Stop 3 bots"));
    await review.findByText(/Bot 3 · Command sent/);
    expect(review.getByText(/Bot 2 · Skipped/)).toBeVisible();
    expect(
        jest.mocked(commands.sendBotCommand).mock.calls.map(([command]) => command.bot_id),
    ).toEqual([1, 3]);
});

test("Start includes each eligible bot on a shared route once", async () => {
    bot(1, ready);
    bot(2, ready);
    bot(3, ready);
    const mission = assign(1);
    state.missionsManager.toggleAssignment(3, mission.getMissionID());
    state.missionSetHidden = true;
    const review = open("Start");
    expect(review.getByText(/hidden on map/)).toBeVisible();
    expect(review.getByLabelText("Bot 2")).toBeDisabled();
    fireEvent.click(review.getByText("Start 2 bots"));
    await review.findByText("Bot 3 · Command sent");
    const plan = mission.packageMissionForHub(state.missionSet.getName());
    expect(jest.mocked(commands.sendBotCommand).mock.calls).toEqual(
        [1, 3].map((bot_id) => [{ bot_id, type: Command_CommandType.MISSION_PLAN, plan }]),
    );
});
