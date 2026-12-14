import { act, render, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";

import MissionsPanel from "../MissionsPanel";
import { JaiaActions } from "../../../context/jaia-actions";
import {
    handleActivateMissionSet,
    handleAddMission,
} from "../../../context/handlers/mission-handlers";
import ButtonList from "../../../components/ButtonList/ButtonList";
import {
    JaiaContext,
    JaiaContextProvider,
    JaiaDispatchContext,
} from "../../../context/JaiaContext";
import {
    coord,
    makeMutableState,
    resetHandlerSingletons,
    squareZone,
} from "../../../context/handlers/__tests__/handler-test-utils";

import { missionSet } from "../../../data/mission_set/mission-set";
import { missionsManager } from "../../../data/missions_manager/missions-manager";
import { exclusionZoneSet } from "../../../data/exclusion_zones/exclusion-zone-set";
import Mission from "../../../data/mission_set/mission";
import { bots } from "../../../data/bots/bots";
import { PortalBotStatus } from "@proto/jaiabot/messages/rest_api";
import { ButtonListTypes } from "../../../types/jaia-system-types";

const botStatusMock1: PortalBotStatus = {
    bot_status: {
        bot_id: 1,
    },
    status_age: 1,
};

const botStatusMock2: PortalBotStatus = {
    bot_status: {
        bot_id: 2,
    },
    status_age: 1,
};

bots.setBot(botStatusMock1);
bots.setBot(botStatusMock2);

beforeEach(async () => {
    missionSet.deleteAllMissions();
    missionsManager.clear();
});

test.skip("Adding two missions to Missions panel", async () => {
    await act(async () => {
        render(
            <JaiaContextProvider>
                <ButtonList buttonListType={ButtonListTypes.SIDE} />
                <MissionsPanel />
            </JaiaContextProvider>,
        );
    });

    // Open Missions panel
    const missionsPanelButton = screen.getByRole("button", { name: "missions-panel" });
    await userEvent.click(missionsPanelButton);

    const addMissionButton = screen.getByRole("button", { name: "add-mission" });
    const missionsList = screen.getByTestId("missions-list");

    // Add first mission
    await userEvent.click(addMissionButton);
    const mission1Accordion = screen.getByText("Mission-1").parentElement;
    const mission1AccordionChildren = Array.from(mission1Accordion.children);
    expect(mission1AccordionChildren[0].textContent).toBe("Mission-1");
    expect(mission1AccordionChildren[1].textContent).toBe("Unassigned");
    expect(Array.from(missionsList.children).length).toBe(1);
    expect(missionSet.getMission(1).getMissionID()).toBe(1);

    // Add second mission
    await userEvent.click(addMissionButton);
    const mission2Accordion = screen.getByText("Mission-2").parentElement;
    const mission2AccordionChildren = Array.from(mission2Accordion.children);
    expect(mission2AccordionChildren[0].textContent).toBe("Mission-2");
    expect(mission2AccordionChildren[1].textContent).toBe("Unassigned");
    expect(Array.from(missionsList.children).length).toBe(2);
    expect(missionSet.getMission(2).getMissionID()).toBe(2);
});

test.skip("Delete all missions", async () => {
    await act(async () => {
        render(
            <JaiaContextProvider>
                <ButtonList buttonListType={ButtonListTypes.SIDE} />
                <MissionsPanel />
            </JaiaContextProvider>,
        );
    });

    // Open Missions panel
    const missionsPanelButton = screen.getByRole("button", { name: "missions-panel" });
    await userEvent.click(missionsPanelButton);

    const addMissionButton = screen.getByRole("button", { name: "add-mission" });
    const deleteAllMissionsButton = screen.getByRole("button", { name: "delete-all-missions" });
    const missionsList = screen.getByTestId("missions-list");

    await userEvent.click(addMissionButton);
    await userEvent.click(addMissionButton);
    await userEvent.click(deleteAllMissionsButton);
    expect(Array.from(missionsList.children).length).toBe(0);
    expect(missionSet.getMission(1)).toBeUndefined();
    expect(missionSet.getMission(2)).toBeUndefined();
});

test.skip("Auto assign two Bots to two missions", async () => {
    await act(async () => {
        render(
            <JaiaContextProvider>
                <ButtonList buttonListType={ButtonListTypes.SIDE} />
                <MissionsPanel />
            </JaiaContextProvider>,
        );
    });

    // Open Missions panel
    const missionsPanelButton = screen.getByRole("button", { name: "missions-panel" });
    await userEvent.click(missionsPanelButton);

    const addMissionButton = screen.getByRole("button", { name: "add-mission" });

    await userEvent.click(addMissionButton);
    await userEvent.click(addMissionButton);
    const autoAssignButton = screen.getByRole("button", { name: "auto-assign-bots" });
    await userEvent.click(autoAssignButton);

    const mission1Accordion = screen.getByText("Mission-1").parentElement;
    const mission1AccordionChildren = Array.from(mission1Accordion.children);
    const mission2Accordion = screen.getByText("Mission-2").parentElement;
    const mission2AccordionChildren = Array.from(mission2Accordion.children);

    expect(mission1AccordionChildren[0].textContent).toBe("Mission-1");
    expect(mission1AccordionChildren[1].textContent).toBe("Bot-1");
    expect(mission2AccordionChildren[0].textContent).toBe("Mission-2");
    expect(mission2AccordionChildren[1].textContent).toBe("Bot-2");
});

test.skip("Opening and closing a mission accordion", async () => {
    await act(async () => {
        render(
            <JaiaContextProvider>
                <ButtonList buttonListType={ButtonListTypes.SIDE} />
                <MissionsPanel />
            </JaiaContextProvider>,
        );
    });

    // Open Missions panel
    const missionsPanelButton = screen.getByRole("button", { name: "missions-panel" });
    await userEvent.click(missionsPanelButton);

    const addMissionButton = screen.getByRole("button", { name: "add-mission" });
    await userEvent.click(addMissionButton);
    const mission1Accordion = screen.getByText("Mission-1").parentElement;
    const duplicateButton = screen.getByRole("button", { name: "duplicate-mission" });
    expect(duplicateButton).toBeVisible();
    await userEvent.click(mission1Accordion);
    expect(duplicateButton).not.toBeVisible();
    await userEvent.click(mission1Accordion);
    expect(duplicateButton).toBeVisible();
});

test.skip("Clicking delete mission button inside mission accordion", async () => {
    await act(async () => {
        render(
            <JaiaContextProvider>
                <ButtonList buttonListType={ButtonListTypes.SIDE} />
                <MissionsPanel />
            </JaiaContextProvider>,
        );
    });

    // Open Missions panel
    const missionsPanelButton = screen.getByRole("button", { name: "missions-panel" });
    await userEvent.click(missionsPanelButton);

    const addMissionButton = screen.getByRole("button", { name: "add-mission" });
    await userEvent.click(addMissionButton);
    const mission1Accordion = screen.getByText("Mission-1").parentElement;
    const deleteButton = screen.getByRole("button", { name: "delete-mission" });
    await userEvent.click(deleteButton);
    expect(mission1Accordion).not.toBeVisible();
    expect(missionSet.getMission(1)).toBeUndefined();
});

test.skip("Assigning and unassigning a Bot to a mission", async () => {
    await act(async () => {
        render(
            <JaiaContextProvider>
                <ButtonList buttonListType={ButtonListTypes.SIDE} />
                <MissionsPanel />
            </JaiaContextProvider>,
        );
    });

    // Open Missions panel
    const missionsPanelButton = screen.getByRole("button", { name: "missions-panel" });
    await userEvent.click(missionsPanelButton);

    // Add mission
    const addMissionButton = screen.getByRole("button", { name: "add-mission" });
    await userEvent.click(addMissionButton);

    // Verify accordion text
    const mission1Accordion = screen.getByText("Mission-1").parentElement;
    const mission1AccordionChildren = Array.from(mission1Accordion.children);
    expect(mission1AccordionChildren[0].textContent).toBe("Mission-1");
    expect(mission1AccordionChildren[1].textContent).toBe("Unassigned");

    // Select Bot 1 from MissionAssignMenu
    const missionAssignMenu = screen.getByRole("combobox");
    await userEvent.click(missionAssignMenu);
    const bot1MenuItem = screen.getByText("Bot-1");
    await userEvent.click(bot1MenuItem);
    expect(mission1AccordionChildren[0].textContent).toBe("Mission-1");
    expect(mission1AccordionChildren[1].textContent).toBe("Bot-1");

    // Select Unassigned from MissionAssignMenu
    await userEvent.click(missionAssignMenu);
    const unassignedMenuItem = screen.getByText("Unassigned");
    await userEvent.click(unassignedMenuItem);
    expect(mission1AccordionChildren[0].textContent).toBe("Mission-1");
    expect(mission1AccordionChildren[1].textContent).toBe("Unassigned");
});

test.skip("Auto-assigning, deleting, auto-assigning", async () => {
    await act(async () => {
        render(
            <JaiaContextProvider>
                <ButtonList buttonListType={ButtonListTypes.SIDE} />
                <MissionsPanel />
            </JaiaContextProvider>,
        );
    });

    // Open Missions panel
    const missionsPanelButton = screen.getByRole("button", { name: "missions-panel" });
    await userEvent.click(missionsPanelButton);

    // Add mission
    const addMissionButton = screen.getByRole("button", { name: "add-mission" });
    await userEvent.click(addMissionButton);
    const mission1Accordion = screen.getByText("Mission-1").parentElement;

    // Auto-assign
    const autoAssignButton = screen.getByRole("button", { name: "auto-assign-bots" });
    await userEvent.click(autoAssignButton);
    const mission1AccordionChildren = Array.from(mission1Accordion.children);
    expect(mission1AccordionChildren[0].textContent).toBe("Mission-1");
    expect(mission1AccordionChildren[1].textContent).toBe("Bot-1");

    // Delete mission
    const deleteButton = screen.getByRole("button", { name: "delete-mission" });
    await userEvent.click(deleteButton);

    // Add mission
    await userEvent.click(addMissionButton);
    await userEvent.click(autoAssignButton);
    const mission2Accordion = screen.getByText("Mission-2").parentElement;
    const mission2AccordionChildren = Array.from(mission2Accordion.children);
    expect(mission2AccordionChildren[0].textContent).toBe("Mission-2");
    expect(mission2AccordionChildren[1].textContent).toBe("Bot-1");
});

/**
 * Exercises Edit Mission Toggles
 */
test.skip("Exercise Mission Edit Toggles", async () => {
    await act(async () => {
        render(
            <JaiaContextProvider>
                <ButtonList buttonListType={ButtonListTypes.SIDE} />
                <MissionsPanel />
            </JaiaContextProvider>,
        );
    });

    // Open Missions panel
    const missionsPanelButton = screen.getByRole("button", { name: "missions-panel" });
    await userEvent.click(missionsPanelButton);

    const addMissionButton = screen.getByRole("button", { name: "add-mission" });

    // Add a mission and verfiy it is in edit mode
    await userEvent.click(addMissionButton);
    const mission1EditToggle = screen.getByRole("checkbox", { name: /mission 1/i });
    await waitFor(() => {
        expect(mission1EditToggle).toBeChecked();
    });
    // Click it and verify it changes state
    await userEvent.click(mission1EditToggle);
    await waitFor(() => {
        expect(mission1EditToggle).not.toBeChecked();
    });

    // Add a second mission and verify only the new mission is in edit mode
    await userEvent.click(addMissionButton);
    const mission2EditToggle = screen.getByRole("checkbox", { name: /mission 2/i });
    await waitFor(() => {
        expect(mission2EditToggle).toBeChecked();
    });
    expect(mission1EditToggle).not.toBeChecked();
    // Click mission 1 and verify both change state
    await userEvent.click(mission1EditToggle);
    await waitFor(() => {
        expect(mission1EditToggle).toBeChecked();
    });
    expect(mission2EditToggle).not.toBeChecked();

    // Add a third mission and test them all together
    await userEvent.click(addMissionButton);
    const mission3EditToggle = screen.getByRole("checkbox", { name: /mission 3/i });
    await waitFor(() => {
        expect(mission1EditToggle).not.toBeChecked();
    });
    expect(mission2EditToggle).not.toBeChecked();
    expect(mission3EditToggle).toBeChecked();
    // Click mission 2 and verify all change state
    await userEvent.click(mission2EditToggle);
    await waitFor(() => {
        expect(mission2EditToggle).toBeChecked();
    });
    expect(mission1EditToggle).not.toBeChecked();
    expect(mission3EditToggle).not.toBeChecked();
    // Click mission 2 again and verify all states
    await userEvent.click(mission2EditToggle);
    await waitFor(() => {
        expect(mission2EditToggle).not.toBeChecked();
    });
    expect(mission1EditToggle).not.toBeChecked();
    expect(mission3EditToggle).not.toBeChecked();
});

test("routing status icons show each mission's level and the set's most urgent", () => {
    resetHandlerSingletons();
    exclusionZoneSet.addZone(squareZone(41.0, -72.0));
    for (const route of [
        [coord(41.0, -72.005), coord(41.0, -71.995)],
        [coord(41.01, -72.005), coord(41.01, -71.995)],
        [],
    ]) {
        const mission = new Mission();
        route.forEach((location) => mission.addWaypoint(location));
        missionSet.addMission(mission);
    }
    render(
        <JaiaContext.Provider value={makeMutableState()}>
            <JaiaDispatchContext.Provider value={jest.fn()}>
                <MissionsPanel />
            </JaiaDispatchContext.Provider>
        </JaiaContext.Provider>,
    );

    expect(screen.getByRole("button", { name: /^Mission set routing status/ })).toHaveClass(
        "error",
    );
    const missionIcons = screen.getAllByRole("button", { name: /^Routing status/ });
    expect(missionIcons.map((icon) => icon.getAttribute("aria-label"))).toEqual([
        "Routing status: the route crosses an exclusion zone",
        "Routing status: nothing to do",
        "Routing status: no waypoints",
    ]);
});

test("missions expand inside the selected set and collapse without changing the command set", async () => {
    resetHandlerSingletons();
    const state = makeMutableState();
    const create = { type: JaiaActions.ADD_MISSION, newSet: true };
    handleAddMission(state, create);
    missionSet.setName("Harbor");
    handleAddMission(state, create);
    missionSet.setName("Channel");
    missionsManager.assign(2, 1);
    const dispatch = jest.fn();
    const view = () => (
        <JaiaContext.Provider value={{ ...state }}>
            <JaiaDispatchContext.Provider value={dispatch}>
                <MissionsPanel workspace />
            </JaiaDispatchContext.Provider>
        </JaiaContext.Provider>
    );
    const { rerender } = render(view());
    const channel = within(screen.getByRole("region", { name: "Channel" }));
    const harbor = within(screen.getByRole("region", { name: "Harbor" }));
    const toggle = channel.getByRole("button", { name: "Select Channel", expanded: true });
    expect(channel.getByText("Bot 2")).toBeVisible();
    expect(harbor.queryByTestId("missions-list")).toBeNull();
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(channel.getByTestId("missions-list")).not.toBeVisible();
    expect(dispatch).not.toHaveBeenCalled();
    await userEvent.click(toggle);
    expect(channel.getByText("Bot 2")).toBeVisible();
    await userEvent.click(toggle);
    await userEvent.click(harbor.getByRole("button", { name: "Select Harbor" }));
    expect(dispatch).toHaveBeenCalledWith({
        type: JaiaActions.ACTIVATE_MISSION_SET,
        inactiveSet: state.inactiveMissionSets[0],
    });
    handleActivateMissionSet(state, dispatch.mock.lastCall[0]);
    rerender(view());
    expect(harbor.getByTestId("missions-list")).toBeVisible();
    expect(channel.queryByTestId("missions-list")).toBeNull();
});
