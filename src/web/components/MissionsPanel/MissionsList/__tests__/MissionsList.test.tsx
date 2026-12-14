import { useReducer } from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";

import MissionsList from "../MissionsList";
import {
    JaiaContext,
    JaiaContextProvider,
    JaiaDispatchContext,
} from "../../../../context/JaiaContext";
import { JaiaActions } from "../../../../context/jaia-actions";
import { handleChangeMissionRepeats } from "../../../../context/handlers/mission-handlers";
import {
    makeMutableState,
    resetHandlerSingletons,
} from "../../../../context/handlers/__tests__/handler-test-utils";

import { missionSet } from "../../../../data/mission_set/mission-set";
import Mission from "../../../../data/mission_set/mission";
import { bots } from "../../../../data/bots/bots";
import { locationA } from "../../../../data/tests/__mocks__/waypoint-mock";
import Task from "../../../../data/tasks/task";
import { JaiaAction } from "../../../../types/context-types";
import { MissionTask_TaskType } from "@proto/jaiabot/messages/mission";
import { RoutingLevel } from "../../../../utils/routing/routing-status";

test.skip("Exercise Duplicate Mission Button", async () => {
    // Pre-seed data model with original mission
    let originalMission = new Mission();
    const originalID = missionSet.addMission(originalMission);
    originalMission.addWaypoint(locationA);

    let task1 = new Task();
    task1.setType(MissionTask_TaskType.DIVE);
    originalMission.setWaypointTask(1, task1);

    // Render the missions list
    await act(async () => {
        render(
            <JaiaContextProvider>
                <MissionsList routingLevels={new Map()} />
            </JaiaContextProvider>,
        );
    });
    const missionsList = screen.getByTestId("missions-list");

    // Verify original mission is displayed
    const mission1Accordion = screen.getByText("Mission-1").parentElement;
    const mission1AccordionChildren = Array.from(mission1Accordion.children);
    expect(mission1AccordionChildren[0].textContent).toBe("Mission-1");
    expect(mission1AccordionChildren[1].textContent).toBe("Unassigned");
    expect(Array.from(missionsList.children).length).toBe(1);
    expect(missionSet.getMission(1).getMissionID()).toBe(1);

    const duplicateMissionButton1 = screen.getByTestId("duplicate-mission-1");
    expect(duplicateMissionButton1).toBeInTheDocument();

    // Click the duplicate button
    await userEvent.click(duplicateMissionButton1);

    // Verify duplicate mission is displayed
    const mission2Accordion = screen.getByText("Mission-2").parentElement;
    const mission2AccordionChildren = Array.from(mission2Accordion.children);
    expect(mission2AccordionChildren[0].textContent).toBe("Mission-2");
    expect(mission2AccordionChildren[1].textContent).toBe("Unassigned");
    expect(Array.from(missionsList.children).length).toBe(2);
    expect(missionSet.getMission(2).getMissionID()).toBe(2);
});

describe("Mission repeats input", () => {
    /**
     * Renders the list with one expanded mission. Dispatches run the repeats handler and
     * re-render, as the reducer does.
     *
     * @param {number} repeats Repeats the mission starts with
     * @returns {{mission: Mission, repeatsInput: HTMLInputElement}} The mission and its input
     */
    function renderMissionsList(repeats: number) {
        missionSet.deleteAllMissions();
        const mission = new Mission();
        const missionID = missionSet.addMission(mission);
        mission.setRepeats(repeats);

        function StubbedContext() {
            const [, rerender] = useReducer((count: number) => count + 1, 0);
            const jaiaDispatch = (action: JaiaAction) => {
                handleChangeMissionRepeats(jaiaContext, action);
                rerender();
            };
            const jaiaContext = makeMutableState();
            jaiaContext.missionAccordionStates[missionID] = true;

            return (
                <JaiaContext.Provider value={jaiaContext}>
                    <JaiaDispatchContext.Provider value={jaiaDispatch}>
                        <MissionsList routingLevels={new Map()} />
                    </JaiaDispatchContext.Provider>
                </JaiaContext.Provider>
            );
        }

        render(<StubbedContext />);
        const repeatsInput = screen.getByLabelText("Repeats") as HTMLInputElement;
        expect(repeatsInput.value).toBe(String(repeats));
        return { mission, repeatsInput };
    }

    afterEach(() => {
        missionSet.deleteAllMissions();
    });

    test("clearing the field keeps the mission's repeats until a new count is typed", async () => {
        const { mission, repeatsInput } = renderMissionsList(4);

        await userEvent.clear(repeatsInput);

        expect(repeatsInput.value).toBe("");
        expect(mission.getRepeats()).toBe(4);

        await userEvent.type(repeatsInput, "5");

        expect(repeatsInput.value).toBe("5");
        expect(mission.getRepeats()).toBe(5);
    });

    test("a cleared field shows the mission's repeats again once left", async () => {
        const { mission, repeatsInput } = renderMissionsList(4);

        await userEvent.clear(repeatsInput);
        await userEvent.tab();

        expect(repeatsInput.value).toBe("4");
        expect(mission.getRepeats()).toBe(4);
    });

    test.each([
        ["0", 1],
        ["101", 100],
    ])("typing %p sets %p repeats", async (typed, expected) => {
        const { mission, repeatsInput } = renderMissionsList(4);

        await userEvent.clear(repeatsInput);
        await userEvent.type(repeatsInput, typed);

        expect(mission.getRepeats()).toBe(expected);
        expect(repeatsInput.value).toBe(String(expected));
    });

    test("pasting a fractional count sets the nearest whole count", async () => {
        const { mission, repeatsInput } = renderMissionsList(4);

        await userEvent.clear(repeatsInput);
        await userEvent.paste("2.6");

        expect(mission.getRepeats()).toBe(3);
        expect(repeatsInput.value).toBe("3");
    });
});

test("tapping a mission's routing status does not expand or collapse its accordion", async () => {
    resetHandlerSingletons();
    const mission = new Mission();
    mission.addWaypoint(locationA);
    const missionID = missionSet.addMission(mission);
    const dispatch = jest.fn();
    render(
        <JaiaContext.Provider value={makeMutableState()}>
            <JaiaDispatchContext.Provider value={dispatch}>
                <MissionsList routingLevels={new Map([[missionID, RoutingLevel.CLEAR]])} />
            </JaiaDispatchContext.Provider>
        </JaiaContext.Provider>,
    );
    const isAccordionAction = () =>
        dispatch.mock.calls.some(
            ([action]) => action.type === JaiaActions.CLICKED_MISSION_ACCORDION,
        );

    await userEvent.click(screen.getByRole("button", { name: /^Routing status/ }));
    expect(isAccordionAction()).toBe(false);

    await userEvent.click(screen.getByText(`Mission-${missionID}`));
    expect(isAccordionAction()).toBe(true);
});

test("each waypoint list collapses independently while mission controls stay available", async () => {
    resetHandlerSingletons();
    const state = makeMutableState();
    const first = new Mission();
    const second = new Mission();
    for (const mission of [first, second]) {
        mission.addWaypoint(locationA);
        const id = missionSet.addMission(mission);
        state.missionAccordionStates[id] = true;
    }
    const dispatch = jest.fn();
    const view = () => (
        <JaiaContext.Provider value={{ ...state }}>
            <JaiaDispatchContext.Provider value={dispatch}>
                <MissionsList workspace routingLevels={new Map()} />
            </JaiaDispatchContext.Provider>
        </JaiaContext.Provider>
    );
    const { rerender } = render(view());
    const [toggle] = screen.getAllByText("Waypoints (1)");
    const [firstTask, secondTask] = screen.getAllByText("No task");
    expect(firstTask).toBeVisible();
    await userEvent.click(toggle);
    expect(firstTask).not.toBeVisible();
    expect(secondTask).toBeVisible();
    expect(screen.queryByLabelText("duplicate-mission")).not.toBeInTheDocument();
    const [speed] = screen.getAllByLabelText("Transit speed");
    expect(speed).toBeVisible();
    first.addWaypoint({ lat: 41, lon: -72 });
    rerender(view());
    expect(toggle).toHaveTextContent("Waypoints (2)");
    expect(firstTask).not.toBeVisible();
    await userEvent.click(toggle);
    expect(firstTask).toBeVisible();
    expect(dispatch).not.toHaveBeenCalled();
    await userEvent.selectOptions(speed, "3");
    expect(dispatch).toHaveBeenCalledWith({
        type: JaiaActions.CHANGE_MISSION_SPEEDS,
        missionID: first.getMissionID(),
        missionSpeeds: { transit: 3 },
    });
});

test("workspace shows all selected bots and keeps other missions' bots unavailable", async () => {
    resetHandlerSingletons();
    const state = makeMutableState();
    const dispatch = jest.fn();
    const id = missionSet.addMission(new Mission());
    state.missionAccordionStates[id] = true;
    for (const bot_id of [1, 2, 3]) bots.setBot({ bot_status: { bot_id } });
    state.missionsManager.assign(2, missionSet.addMission(new Mission()));
    state.missionsManager.toggleAssignment(1, id);
    state.missionsManager.toggleAssignment(3, id);
    render(
        <JaiaContext.Provider value={state}>
            <JaiaDispatchContext.Provider value={dispatch}>
                <MissionsList workspace routingLevels={new Map()} />
            </JaiaDispatchContext.Provider>
        </JaiaContext.Provider>,
    );
    expect(screen.getByText("Bots 1, 3")).toBeVisible();
    expect(screen.getByLabelText("Assign Bot 2 to Mission 1")).toBeDisabled();
    const third = screen.getByLabelText("Assign Bot 3 to Mission 1");
    expect(third).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(third);
    expect(dispatch).toHaveBeenCalledWith({
        type: JaiaActions.TOGGLE_MISSION_BOT,
        missionID: id,
        botID: 3,
    });
});
