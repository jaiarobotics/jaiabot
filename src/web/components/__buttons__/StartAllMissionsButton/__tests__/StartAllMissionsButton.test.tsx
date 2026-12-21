import { act, render, RenderResult, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";

import StartAllMissionsButton from "../StartAllMissionsButton";
import { JaiaContextProvider } from "../../../../context/JaiaContext";

import Mission from "../../../../data/mission_set/mission";
import { bots } from "../../../../data/bots/bots";
import { jaia_rest_api } from "../../../../utils/jaia-rest-api";
import { missionSet } from "../../../../data/mission_set/mission-set";

import { PortalBotStatus } from "@proto/jaiabot/messages/rest_api";
import { MissionState } from "@proto/jaiabot/messages/mission";
import { missionsManager } from "../../../../data/missions_manager/missions-manager";
import { exclusionZoneSet } from "../../../../data/exclusion_zones/exclusion-zone-set";
import { dismissNotification, getNotifications } from "../../../../utils/notifications";

// Place user in control by default
jest.mock("../../../../utils/commands", () => {
    const originalModule = jest.requireActual("../../../../utils/commands");
    return {
        ...originalModule,
        isControllingClient: jest.fn(() => true),
    };
});

// Ready
const botStatusMock1: PortalBotStatus = {
    bot_status: {
        bot_id: 1,
        mission_state: MissionState.PRE_DEPLOYMENT__WAIT_FOR_MISSION_PLAN,
        battery_percent: 75,
    },
    status_age: 1_000_000, // microseconds
};

// Status age error
const botStatusMock2: PortalBotStatus = {
    bot_status: {
        bot_id: 2,
        mission_state: MissionState.PRE_DEPLOYMENT__WAIT_FOR_MISSION_PLAN,
    },
    status_age: 40_000_000, // microseconds
};

// Mission state error
const botStatusMock3: PortalBotStatus = {
    bot_status: {
        bot_id: 3,
        mission_state: MissionState.PRE_DEPLOYMENT__IDLE,
    },
    status_age: 1_000_000, // microseconds
};

// No mission assigned error
const botStatusMock4: PortalBotStatus = {
    bot_status: {
        bot_id: 4,
        mission_state: MissionState.PRE_DEPLOYMENT__WAIT_FOR_MISSION_PLAN,
    },
    status_age: 1_000_000, // microseconds
};

// Battery error
const botStatusMock5: PortalBotStatus = {
    bot_status: {
        bot_id: 5,
        mission_state: MissionState.IN_MISSION__UNDERWAY__MOVEMENT__TRANSIT,
        battery_percent: 15,
    },
    status_age: 1_000_000, // microseconds
};

// Ready
const botStatusMock6: PortalBotStatus = {
    bot_status: {
        bot_id: 6,
        mission_state: MissionState.IN_MISSION__UNDERWAY__MOVEMENT__TRANSIT,
        battery_percent: 50,
    },
    status_age: 1_000_000, // microseconds
};

// Set up data model
bots.setBot(botStatusMock2);
bots.setBot(botStatusMock3);
bots.setBot(botStatusMock4);
bots.setBot(botStatusMock5);

const missionWithWaypoint = () => {
    const mission = new Mission();
    mission.addWaypoint({ lat: 41.0, lon: -72.0 });
    return mission;
};

const missionID1 = missionSet.addMission(missionWithWaypoint());
const missionID2 = missionSet.addMission(missionWithWaypoint());
const missionID3 = missionSet.addMission(missionWithWaypoint());

missionsManager.assign(1, missionID1);
missionsManager.assign(5, missionID2);

jest.spyOn(jaia_rest_api, "request").mockResolvedValue({
    command_result: { command_sent: true },
});

test("0 Bots ready to start a mission", async () => {
    render(
        <JaiaContextProvider>
            <StartAllMissionsButton
                bots={bots.getBots()}
                missions={missionSet.getMissions()}
                missionSetName="Mission Set"
            />
        </JaiaContextProvider>,
    );
    const button = screen.getByRole("button", { name: "start-all-missions" });
    await userEvent.click(button);

    expect(screen.getByText("Alert")).toBeInTheDocument();
    expect(
        screen.getByText(
            "Cannot send mission to Bot: 2 because it does not have comms with the Hub.",
        ),
    ).toBeInTheDocument();
    expect(
        screen.getByText(
            "Cannot send mission to Bot: 3 because it needs to be activated to receive a mission.",
        ),
    ).toBeInTheDocument();
    expect(
        screen.getByText(
            "Cannot send mission to Bot: 4 because it does not have an assigned mission.",
        ),
    ).toBeInTheDocument();
    expect(
        screen.getByText("Cannot send mission to Bot: 5 because it has a critically low battery."),
    ).toBeInTheDocument();

    // Close dialog
    const closeButton = screen.getByText("Close");
    await userEvent.click(closeButton);
    expect(screen.queryByText("Alert")).toBeNull();
});

test("1 Bot ready to start a mission", async () => {
    bots.setBot(botStatusMock1);

    render(
        <JaiaContextProvider>
            <StartAllMissionsButton
                bots={bots.getBots()}
                missions={missionSet.getMissions()}
                missionSetName="Mission Set"
            />
        </JaiaContextProvider>,
    );

    const button = screen.getByRole("button", { name: "start-all-missions" });
    await userEvent.click(button);

    expect(screen.getByText("Confirm")).toBeInTheDocument();
    expect(screen.getByText("Send mission to Bot: 1")).toBeInTheDocument();
    expect(
        screen.getByText(
            "Cannot send mission to Bot: 2 because it does not have comms with the Hub.",
        ),
    ).toBeInTheDocument();
    expect(
        screen.getByText(
            "Cannot send mission to Bot: 3 because it needs to be activated to receive a mission.",
        ),
    ).toBeInTheDocument();
    expect(
        screen.getByText(
            "Cannot send mission to Bot: 4 because it does not have an assigned mission.",
        ),
    ).toBeInTheDocument();
    expect(
        screen.getByText("Cannot send mission to Bot: 5 because it has a critically low battery."),
    ).toBeInTheDocument();
    expect(screen.getByText("Start Mission")).toBeInTheDocument();

    // Cancel dialog
    const cancelButton = screen.getByText("Cancel");
    await userEvent.click(cancelButton);
    expect(screen.queryByText("Confirm")).toBeNull();
});

test("2 Bots ready to start missions", async () => {
    bots.setBot(botStatusMock6);
    missionsManager.assign(6, missionID3);

    render(
        <JaiaContextProvider>
            <StartAllMissionsButton
                bots={bots.getBots()}
                missions={missionSet.getMissions()}
                missionSetName="Mission Set"
            />
        </JaiaContextProvider>,
    );

    const button = screen.getByRole("button", { name: "start-all-missions" });
    await userEvent.click(button);

    expect(screen.getByText("Confirm")).toBeInTheDocument();
    expect(screen.getByText("Send missions to Bots: 1, 6")).toBeInTheDocument();
    expect(
        screen.getByText(
            "Cannot send mission to Bot: 2 because it does not have comms with the Hub.",
        ),
    ).toBeInTheDocument();
    expect(
        screen.getByText(
            "Cannot send mission to Bot: 3 because it needs to be activated to receive a mission.",
        ),
    ).toBeInTheDocument();
    expect(
        screen.getByText(
            "Cannot send mission to Bot: 4 because it does not have an assigned mission.",
        ),
    ).toBeInTheDocument();
    expect(
        screen.getByText("Cannot send mission to Bot: 5 because it has a critically low battery."),
    ).toBeInTheDocument();
    expect(screen.getByText("Cancel")).toBeInTheDocument();

    // Start missions
    const startMissionsButton = screen.getByText("Start Missions");
    await userEvent.click(startMissionsButton);
    expect(screen.queryByText("Confirm")).toBeNull();
});

test("All Bots ready to start missions", async () => {
    bots.getBots().clear();
    missionsManager.clear();

    bots.setBot(botStatusMock1);
    bots.setBot(botStatusMock6);

    missionsManager.assign(1, missionID1);
    missionsManager.assign(6, missionID3);

    render(
        <JaiaContextProvider>
            <StartAllMissionsButton
                bots={bots.getBots()}
                missions={missionSet.getMissions()}
                missionSetName="Mission Set"
            />
        </JaiaContextProvider>,
    );

    const button = screen.getByRole("button", { name: "start-all-missions" });
    await userEvent.click(button);

    expect(screen.getByText("Confirm")).toBeInTheDocument();
    expect(screen.getByText("Send missions to Bots: 1, 6")).toBeInTheDocument();
    expect(
        screen.queryByText(
            "Cannot send mission to Bot: 2 because it does not have comms with the Hub.",
        ),
    ).toBeNull();
    expect(screen.getByText("Start Missions")).toBeInTheDocument();
    expect(screen.getByText("Cancel")).toBeInTheDocument();
});

test("A Bot whose mission has no waypoints is not sent a mission", async () => {
    bots.getBots().clear();
    missionsManager.clear();

    bots.setBot(botStatusMock1);
    bots.setBot(botStatusMock6);

    missionsManager.assign(1, missionID1);
    missionsManager.assign(6, missionSet.addMission(new Mission()));

    render(
        <JaiaContextProvider>
            <StartAllMissionsButton
                bots={bots.getBots()}
                missions={missionSet.getMissions()}
                missionSetName="Mission Set"
            />
        </JaiaContextProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "start-all-missions" }));

    expect(screen.getByText("Send mission to Bot: 1")).toBeInTheDocument();
    expect(
        screen.getByText(
            "Cannot send mission to Bot: 6 because its mission does not have any waypoints.",
        ),
    ).toBeInTheDocument();

    const request = jest.mocked(jaia_rest_api.request);
    request.mockClear();
    await userEvent.click(screen.getByText("Start Mission"));
    expect(request.mock.calls.flatMap(([apiRequest]) => apiRequest.target?.bots)).toEqual([1]);
});

describe("confirming Start All Missions", () => {
    const sentBotIDs = () =>
        jest
            .mocked(jaia_rest_api.request)
            .mock.calls.flatMap(([apiRequest]) => apiRequest.target?.bots);
    const notSentToBot6 =
        "Mission not sent to Bot: 6 because it is no longer ready to start a mission.";
    const missionChangedForBot6 =
        "Mission not sent to Bot: 6 because its mission changed since the confirmation dialog opened.";
    const warnings = () => getNotifications().map((notification) => notification.message);

    let view: RenderResult;
    const button = (missions: Map<number, Mission>) => (
        <JaiaContextProvider>
            <StartAllMissionsButton
                bots={bots.getBots()}
                missions={missions}
                missionSetName="Mission Set"
            />
        </JaiaContextProvider>
    );

    const holdFirstRequest = () => {
        let release: () => void;
        jest.mocked(jaia_rest_api.request).mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    release = () => resolve({ command_result: { command_sent: true } });
                }),
        );
        return () => act(async () => release());
    };

    beforeEach(() => {
        getNotifications().forEach((notification) => dismissNotification(notification.id));
        bots.getBots().clear();
        missionsManager.clear();
        bots.setBot(botStatusMock1);
        bots.setBot(botStatusMock3);
        bots.setBot(botStatusMock6);
        missionsManager.assign(1, missionID1);
        missionsManager.assign(3, missionID2);
        missionsManager.assign(6, missionID3);

        view = render(button(missionSet.getMissions()));
    });

    test("sends one mission plan to each ready Bot and none to the rest", async () => {
        await userEvent.click(screen.getByRole("button", { name: "start-all-missions" }));
        expect(screen.getByText("Send missions to Bots: 1, 6")).toBeInTheDocument();

        await userEvent.click(screen.getByText("Start Missions"));
        expect(sentBotIDs()).toEqual([1, 6]);
    });

    test("skips a Bot that stopped being ready while the dialog was open", async () => {
        await userEvent.click(screen.getByRole("button", { name: "start-all-missions" }));
        expect(screen.getByText("Send missions to Bots: 1, 6")).toBeInTheDocument();

        bots.setBot({
            ...botStatusMock6,
            bot_status: {
                ...botStatusMock6.bot_status,
                mission_state: MissionState.PRE_DEPLOYMENT__IDLE,
            },
        });
        await userEvent.click(screen.getByText("Start Missions"));

        expect(sentBotIDs()).toEqual([1]);
        expect(warnings()).toContain(notSentToBot6);
    });

    test("skips a Bot that stopped being ready while an earlier mission was being sent", async () => {
        const releaseFirstRequest = holdFirstRequest();
        await userEvent.click(screen.getByRole("button", { name: "start-all-missions" }));
        await userEvent.click(screen.getByText("Start Missions"));
        expect(sentBotIDs()).toEqual([1]);

        bots.setBot({ ...botStatusMock6, status_age: 40_000_000 });
        await releaseFirstRequest();

        expect(sentBotIDs()).toEqual([1]);
        expect(warnings()).toContain(notSentToBot6);
    });

    test("skips a Bot reassigned to a mission without waypoints while an earlier mission was being sent", async () => {
        const releaseFirstRequest = holdFirstRequest();
        await userEvent.click(screen.getByRole("button", { name: "start-all-missions" }));
        await userEvent.click(screen.getByText("Start Missions"));
        expect(sentBotIDs()).toEqual([1]);

        missionsManager.assign(6, missionSet.addMission(new Mission()));
        await releaseFirstRequest();

        expect(sentBotIDs()).toEqual([1]);
        expect(warnings()).toContain(notSentToBot6);
    });

    test("skips a Bot whose mission was emptied by a replaced mission set while an earlier mission was being sent", async () => {
        const releaseFirstRequest = holdFirstRequest();
        await userEvent.click(screen.getByRole("button", { name: "start-all-missions" }));
        await userEvent.click(screen.getByText("Start Missions"));

        const replacedMissions = new Map(missionSet.getMissions());
        replacedMissions.set(missionID3, new Mission());
        view.rerender(button(replacedMissions));
        await releaseFirstRequest();

        expect(sentBotIDs()).toEqual([1]);
        expect(warnings()).toContain(notSentToBot6);
    });

    test("skips a Bot whose mission was edited while an earlier mission was being sent", async () => {
        const editedMission = missionWithWaypoint();
        missionsManager.assign(6, missionSet.addMission(editedMission));
        const releaseFirstRequest = holdFirstRequest();
        await userEvent.click(screen.getByRole("button", { name: "start-all-missions" }));
        await userEvent.click(screen.getByText("Start Missions"));

        editedMission.addWaypoint({ lat: 41.5, lon: -72.5 });
        await releaseFirstRequest();

        expect(sentBotIDs()).toEqual([1]);
        expect(warnings()).toContain(missionChangedForBot6);
    });

    test("skips a Bot reassigned to a different route while an earlier mission was being sent", async () => {
        const otherMission = new Mission();
        otherMission.addWaypoint({ lat: 41.5, lon: -72.5 });
        const otherMissionID = missionSet.addMission(otherMission);
        const releaseFirstRequest = holdFirstRequest();
        await userEvent.click(screen.getByRole("button", { name: "start-all-missions" }));
        await userEvent.click(screen.getByText("Start Missions"));

        missionsManager.assign(6, otherMissionID);
        await releaseFirstRequest();

        expect(sentBotIDs()).toEqual([1]);
        expect(warnings()).toContain(missionChangedForBot6);
    });

    test("keeps the plans it confirmed when a later dialog opens while it is sending", async () => {
        const editedMission = missionWithWaypoint();
        missionsManager.assign(6, missionSet.addMission(editedMission));
        const releaseFirstRequest = holdFirstRequest();
        await userEvent.click(screen.getByRole("button", { name: "start-all-missions" }));
        await userEvent.click(screen.getByText("Start Missions"));

        editedMission.addWaypoint({ lat: 41.5, lon: -72.5 });
        await userEvent.click(screen.getByRole("button", { name: "start-all-missions" }));
        await userEvent.click(screen.getByText("Cancel"));
        await releaseFirstRequest();

        expect(sentBotIDs()).toEqual([1]);
        expect(warnings()).toContain(missionChangedForBot6);
    });

    test("skips a Bot whose mission was edited while the dialog was open", async () => {
        const editedMission = missionWithWaypoint();
        missionsManager.assign(6, missionSet.addMission(editedMission));
        await userEvent.click(screen.getByRole("button", { name: "start-all-missions" }));

        editedMission.addWaypoint({ lat: 41.5, lon: -72.5 });
        await userEvent.click(screen.getByText("Start Missions"));

        expect(sentBotIDs()).toEqual([1]);
        expect(warnings()).toContain(missionChangedForBot6);
    });

    test("reports a Bot skipped at confirmation while a mission is still being sent", async () => {
        holdFirstRequest();
        await userEvent.click(screen.getByRole("button", { name: "start-all-missions" }));

        bots.setBot({ ...botStatusMock1, status_age: 40_000_000 });
        await userEvent.click(screen.getByText("Start Missions"));

        expect(sentBotIDs()).toEqual([6]);
        expect(warnings()).toContain(
            "Mission not sent to Bot: 1 because it is no longer ready to start a mission.",
        );
    });

    test("reports a Bot skipped between sends while a later mission is still being sent", async () => {
        bots.setBot({
            ...botStatusMock1,
            bot_status: { ...botStatusMock1.bot_status, bot_id: 7 },
        });
        missionsManager.assign(7, missionID2);
        view.rerender(button(missionSet.getMissions()));
        const releaseFirstRequest = holdFirstRequest();
        holdFirstRequest();
        await userEvent.click(screen.getByRole("button", { name: "start-all-missions" }));
        await userEvent.click(screen.getByText("Start Missions"));

        bots.setBot({ ...botStatusMock6, status_age: 40_000_000 });
        await releaseFirstRequest();

        expect(sentBotIDs()).toEqual([1, 7]);
        expect(warnings()).toContain(notSentToBot6);
    });

    test("does not send to a Bot that became ready after the dialog opened", async () => {
        await userEvent.click(screen.getByRole("button", { name: "start-all-missions" }));

        bots.setBot({
            ...botStatusMock3,
            bot_status: {
                ...botStatusMock3.bot_status,
                mission_state: MissionState.PRE_DEPLOYMENT__WAIT_FOR_MISSION_PLAN,
                battery_percent: 75,
            },
        });
        await userEvent.click(screen.getByText("Start Missions"));

        expect(sentBotIDs()).toEqual([1, 6]);
    });
});

describe("route warnings", () => {
    const WEST = { lat: 41.0, lon: -72.005 };
    const EAST = { lat: 41.0, lon: -71.995 };

    beforeEach(() =>
        exclusionZoneSet.addZone({
            vertices: [
                { lat: 40.9995, lon: -72.0005 },
                { lat: 40.9995, lon: -71.9995 },
                { lat: 41.0005, lon: -71.9995 },
                { lat: 41.0005, lon: -72.0005 },
            ],
        }),
    );
    afterEach(() => exclusionZoneSet.clearZones());

    test("list the Bots each warning applies to", async () => {
        bots.getBots().clear();
        missionsManager.clear();

        // Bots 1 and 6 run routes across the zone; Bot 7's path to its first waypoint crosses it;
        // Bot 8's route goes around it, but its return leg crosses it
        const crossing = (): Mission => {
            const mission = new Mission();
            mission.addWaypoint(WEST);
            mission.addWaypoint(EAST);
            return mission;
        };
        const beyond = new Mission();
        beyond.addWaypoint(EAST);
        const repeating = new Mission();
        repeating.addWaypoint(WEST);
        repeating.addWaypoint({ lat: 41.01, lon: -72.005 });
        repeating.addWaypoint({ lat: 41.01, lon: -71.995 });
        repeating.addWaypoint(EAST);
        repeating.setRepeats(2);
        for (const [botID, mission] of [
            [1, crossing()],
            [6, crossing()],
            [7, beyond],
            [8, repeating],
        ] as [number, Mission][]) {
            bots.setBot({
                ...botStatusMock1,
                bot_status: { ...botStatusMock1.bot_status, bot_id: botID, location: WEST },
            });
            missionsManager.assign(botID, missionSet.addMission(mission));
        }

        render(
            <JaiaContextProvider>
                <StartAllMissionsButton
                    bots={bots.getBots()}
                    missions={missionSet.getMissions()}
                    missionSetName="Mission Set"
                />
            </JaiaContextProvider>,
        );
        await userEvent.click(screen.getByRole("button", { name: "start-all-missions" }));

        expect(screen.getByText("Send missions to Bots: 1, 6, 7, 8")).toBeInTheDocument();
        expect(
            screen.getByText("Mission routes cross an exclusion zone for Bots: 1, 6."),
        ).toBeInTheDocument();
        expect(
            screen.getByText(
                /^The path to the first waypoint crosses an exclusion zone for Bot: 7\./,
            ),
        ).toBeInTheDocument();
        expect(
            screen.getByText(
                /^The return leg from the last waypoint back to waypoint 1 crosses an exclusion zone for Bot: 8\./,
            ),
        ).toBeInTheDocument();
        expect(screen.getByText("Start Missions")).toBeInTheDocument();
    });
});
