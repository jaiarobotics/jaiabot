import { render, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";

import BotDetails from "../BotDetails";
import { JaiaContext, JaiaDispatchContext } from "../../../context/JaiaContext";
import { JaiaActions } from "../../../context/jaia-actions";
import { makeMutableState } from "../../../context/handlers/__tests__/handler-test-utils";

import Mission from "../../../data/mission_set/mission";
import { bots } from "../../../data/bots/bots";
import { hubs, Hubs } from "../../../data/hubs/hubs";
import { jaiaGlobal } from "../../../data/jaia_global/jaia-global";
import { missionSet } from "../../../data/mission_set/mission-set";
import { missionsManager } from "../../../data/missions_manager/missions-manager";

import { BotAccordionNames, BotAccordionStates } from "../../../types/context-types";
import { NodeTypes } from "../../../types/jaia-system-types";
import { UNASSIGNED_ID } from "../../../utils/constants";

import { HealthState } from "@proto/goby/middleware/protobuf/coroner";
import { Warning } from "@proto/jaiabot/messages/health";
import { Link } from "@proto/jaiabot/messages/link";
import { MissionState } from "@proto/jaiabot/messages/mission";
import { PortalBotStatus, PortalHubStatus } from "@proto/jaiabot/messages/rest_api";

const IDLE_BOT_ID = 1;
const UNDERWAY_BOT_ID = 2;
const SILENT_BOT_ID = 3;

const hubStatus: PortalHubStatus = {
    hub_status: {
        hub_id: 1,
        health_state: HealthState.HEALTH__OK,
        location: { lat: 41.6626, lon: -71.2731 },
    },
    status_age: 0,
};

const idleBotStatus: PortalBotStatus = {
    bot_status: {
        bot_id: IDLE_BOT_ID,
        health_state: HealthState.HEALTH__OK,
        mission_state: MissionState.PRE_DEPLOYMENT__IDLE,
        battery_percent: 87.4,
        wifi_link_quality_percentage: 92,
        link: Link.LINK_WIFI,
        location: { lat: 41.6614, lon: -71.2722 },
        hdop: 1.01,
        pdop: 2.2,
        speed: { over_ground: 0.5 },
        attitude: { heading: 166, pitch: 85, roll: -57, course_over_ground: 180 },
        calibration_status: 3,
        temperature: 14.96,
        depth: 1.25,
    },
    status_age: 1_000_000,
    active_link_status_age: [{ link: Link.LINK_WIFI, age: 1_000_000 }],
};

const underwayBotStatus: PortalBotStatus = {
    bot_status: {
        bot_id: UNDERWAY_BOT_ID,
        health_state: HealthState.HEALTH__DEGRADED,
        warning: [Warning.WARNING__MISSION__DATA__GPS_FIX_DEGRADED],
        mission_state: MissionState.IN_MISSION__UNDERWAY__MOVEMENT__TRANSIT,
        battery_percent: 63,
        link: Link.LINK_XBEE,
        location: { lat: 41.66, lon: -71.27 },
        active_goal: 2,
        distance_to_active_goal: 12.3,
        repeat_index: 1,
    },
    status_age: 12_000_000,
    active_mission_plan: { repeats: 3 },
    active_link_status_age: [
        { link: Link.LINK_XBEE, age: 2_000_000 },
        { link: Link.LINK_HUB2HUB, age: 12_000_000 },
    ],
};

const silentBotStatus: PortalBotStatus = {
    bot_status: { bot_id: SILENT_BOT_ID },
    status_age: 40_000_000,
};

const allClosed: BotAccordionStates = {
    quickLook: false,
    commLinks: false,
    commands: false,
    advancedCommands: false,
    health: false,
    data: false,
    gps: false,
    imu: false,
    sensor: false,
};

const allOpen = Object.fromEntries(
    Object.keys(allClosed).map((name) => [name, true]),
) as unknown as BotAccordionStates;

const accordionTitles: [BotAccordionNames, keyof BotAccordionStates, string][] = [
    [BotAccordionNames.QUICKLOOK, "quickLook", "Quick Look"],
    [BotAccordionNames.COMMANDS, "commands", "Commands"],
    [BotAccordionNames.ADVANCED_COMMANDS, "advancedCommands", "Advanced Commands"],
    [BotAccordionNames.HEALTH, "health", "Health"],
    [BotAccordionNames.COMM_LINKS, "commLinks", "Comm Links"],
    [BotAccordionNames.DATA, "data", "Data"],
    [BotAccordionNames.GPS, "gps", "GPS"],
    [BotAccordionNames.IMU, "imu", "IMU"],
    [BotAccordionNames.SENSOR, "sensor", "Sensors"],
];

const dispatch = jest.fn();

function renderBotDetails(botID: number, botAccordionStates = allClosed, hubsModel = hubs) {
    jaiaGlobal.setSelectedNode({ type: NodeTypes.NONE, id: UNASSIGNED_ID });
    if (botID !== UNASSIGNED_ID) {
        jaiaGlobal.setSelectedNode({ type: NodeTypes.BOT, id: botID });
    }
    const context = { ...makeMutableState(), hubs: hubsModel, botAccordionStates };
    return render(
        <JaiaContext.Provider value={context}>
            <JaiaDispatchContext.Provider value={dispatch}>
                <BotDetails />
            </JaiaDispatchContext.Provider>
        </JaiaContext.Provider>,
    );
}

beforeAll(() => {
    hubs.setHub(hubStatus);
    bots.setBot(idleBotStatus);
    bots.setBot(underwayBotStatus);
    bots.setBot(silentBotStatus);

    const mission = new Mission();
    mission.addWaypoint({ lat: 41.6601, lon: -71.2701 });
    mission.addWaypoint({ lat: 41.6602, lon: -71.2702 });
    missionsManager.assign(UNDERWAY_BOT_ID, missionSet.addMission(mission));
});

const OWN_ELEMENTS = [
    ".node-details",
    ".details-heading",
    ".title-bar",
    ".close-button",
    ".details-toolbar",
    ".accordions-container",
    ".accordion-container",
    ".accordion-summary",
    ".accordion-details-buttons",
    ".health-row",
    "h2",
    "h4",
    "table",
].join(", ");

/**
 * Lists the elements the panel is built from, indented by how deeply they are nested
 *
 * @param {Element} element Rendered element to start from
 * @param {number} depth Number of listed elements that contain `element`
 * @returns {string[]} One line per element: tag, ID, class names and, for a title, its text
 */
function getOutline(element: Element, depth = 0): string[] {
    const lines: string[] = [];
    let childDepth = depth;
    if (element.matches(OWN_ELEMENTS)) {
        const id = element.id ? `#${element.id}` : "";
        const classNames = Array.from(element.classList)
            .filter((className) => !className.startsWith("Mui") && !className.startsWith("css-"))
            .map((className) => `.${className}`)
            .join("");
        const text = element.matches(".accordion-summary, h2, h4")
            ? ` "${element.textContent}"`
            : "";
        lines.push(
            `${"  ".repeat(depth)}${element.tagName.toLowerCase()}${id}${classNames}${text}`,
        );
        childDepth += 1;
    }
    for (const child of Array.from(element.children)) {
        lines.push(...getOutline(child, childDepth));
    }
    return lines;
}

function getSummary(title: string) {
    return Array.from(document.querySelectorAll<HTMLElement>(".accordion-summary")).find(
        (summary) => summary.textContent === title,
    );
}

function getAccordion(title: string) {
    return getSummary(title).closest<HTMLElement>(".accordion-container");
}

/**
 * Reads the label, value and class name of each row of the table in an accordion
 *
 * @param {string} title Title of the accordion holding the table
 * @returns {string[][]} Label, value and class name of each row
 */
function getRows(title: string) {
    const table = getAccordion(title).querySelector("table");
    return Array.from(table.rows).map((row) => [
        ...Array.from(row.cells).map((cell) => cell.textContent),
        row.className,
    ]);
}

function getExpandedTitles() {
    return accordionTitles
        .map(([, , title]) => title)
        .filter((title) => getSummary(title).getAttribute("aria-expanded") === "true");
}

test("Render the structure of the panel", () => {
    const { container } = renderBotDetails(UNDERWAY_BOT_ID);

    expect(getOutline(container)).toEqual([
        "div.node-details",
        "  div.details-heading",
        "    div.title-bar",
        '      h2 "Bot 2"',
        '      h4 "Mission 1"',
        "      div.close-button",
        "    div.details-toolbar",
        "  div#bot-details-accordions-container.accordions-container",
        "    div.accordion-container",
        '      button.accordion-summary "Quick Look"',
        "      table",
        "    div.accordion-container",
        '      button.accordion-summary "Commands"',
        "      div.accordion-details-buttons.bot-commands",
        "      div.accordion-container",
        '        button.accordion-summary "Advanced Commands"',
        "        div.accordion-details-buttons.advanced-commands",
        "    div.accordion-container",
        '      button.accordion-summary "Health"',
        "      div.health-row",
        "    div.accordion-container",
        '      button.accordion-summary "Comm Links"',
        "      table",
        "    div.accordion-container",
        '      button.accordion-summary "Data"',
        "      div.accordion-container",
        '        button.accordion-summary "GPS"',
        "        table",
        "      div.accordion-container",
        '        button.accordion-summary "IMU"',
        "        table",
        "      div.accordion-container",
        '        button.accordion-summary "Sensors"',
        "        table",
    ]);
    expect(document.querySelector(".advanced-commands")).toHaveClass("MuiAccordionDetails-root");
    expect(document.querySelector(".bot-commands")).not.toHaveClass("MuiAccordionDetails-root");
});

test("Render the heading and toolbar", () => {
    renderBotDetails(UNDERWAY_BOT_ID);

    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Bot 2");
    expect(screen.getByRole("heading", { level: 4 })).toHaveTextContent("Mission 1");

    const toolbar = document.querySelector(".details-toolbar") as HTMLElement;
    const toolbarButtons = within(toolbar).getAllByRole("button");
    expect(toolbarButtons.map((button) => button.getAttribute("aria-label"))).toEqual([
        "stop-individual-bot",
        "start-mission-individual-bot",
        "delete-mission",
    ]);
});

test("Render the command buttons", () => {
    renderBotDetails(IDLE_BOT_ID, allOpen);

    const commands = document.querySelector(".bot-commands") as HTMLElement;
    const commandButtons = within(commands).getAllByRole("button");
    expect(commandButtons.map((button) => button.getAttribute("aria-label"))).toEqual([
        "activate-individual-bot",
        "data-offload-individual-bot",
        "enter-remote-control",
        "next-task",
    ]);

    const advancedCommands = document.querySelector(".advanced-commands") as HTMLElement;
    expect(within(advancedCommands).getAllByRole("button")).toHaveLength(3);
});

test("Render the data of an idle Bot", () => {
    renderBotDetails(IDLE_BOT_ID);

    expect(getRows("Quick Look")).toEqual([
        ["Status Age", "1 s", ""],
        ["Mission State", "PRE_DEPLOYMENT\nIDLE", ""],
        ["Battery", "87.40%", ""],
        ["Repeat Number", "N/A", ""],
        ["Target Waypoint", "N/A", ""],
        ["Waypoint Distance", "N/A", ""],
        ["Hub Distance", "153.0 m", ""],
        ["Wi-Fi Link Quality", "92", ""],
        ["Data Logging", "FALSE", ""],
    ]);
    expect(getRows("Comm Links")).toEqual([["WIFI", "1 s", ""]]);
    expect(getRows("GPS")).toEqual([
        ["Latitude", "41.66140° N", ""],
        ["Longitude", "71.27220° W", ""],
        ["HDOP", "1.01", ""],
        ["PDOP", "2.20", ""],
        ["Ground Speed", "0.50 m/s", ""],
        ["Course Over Ground", "180.00", ""],
    ]);
    expect(getRows("IMU")).toEqual([
        ["Heading", "166.00°", ""],
        ["Pitch", "85.00°", ""],
        ["IMU Cal", "3", ""],
    ]);
    expect(getRows("Sensors")).toEqual([
        ["Temperature", "14.96 °C", ""],
        ["Depth", "1.25 m", ""],
    ]);
    expect(screen.getByText("HEALTH__OK")).toBeInTheDocument();
});

test("Render the data of an underway Bot", () => {
    renderBotDetails(UNDERWAY_BOT_ID);

    expect(getRows("Quick Look")).toEqual([
        ["Status Age", "12 s", "health-state-degraded"],
        ["Mission State", "IN_MISSION\nUNDERWAY\nMOVEMENT\nTRANSIT", ""],
        ["Battery", "63.00%", ""],
        ["Repeat Number", "2 of 3", ""],
        ["Target Waypoint", "2", ""],
        ["Waypoint Distance", "12.3 m", ""],
        ["Hub Distance", "387.2 m", ""],
        ["Wi-Fi Link Quality", "N/A", ""],
        ["Data Logging", "TRUE", ""],
    ]);
    expect(getRows("Comm Links")).toEqual([
        ["XBEE", "2 s", ""],
        ["HUB2HUB", "12 s", "health-state-degraded"],
    ]);
    expect(screen.getByText("WARNING__MISSION__DATA__GPS_FIX_DEGRADED")).toBeInTheDocument();
});

test("Render a Bot that has stopped reporting", () => {
    renderBotDetails(SILENT_BOT_ID);

    expect(screen.getByRole("heading", { level: 4 })).toHaveTextContent("No Mission");
    expect(getRows("Quick Look")[0]).toEqual(["Status Age", "40 s", "health-state-failed"]);
    expect(getRows("Comm Links")).toEqual([["No active links", "N/A", ""]]);
});

test("Render nothing without a selected Bot or without a Hub", () => {
    expect(renderBotDetails(UNASSIGNED_ID).container).toBeEmptyDOMElement();
    expect(renderBotDetails(IDLE_BOT_ID, allClosed, new Hubs()).container).toBeEmptyDOMElement();
});

test("Render every accordion closed when no accordion state is set", () => {
    renderBotDetails(IDLE_BOT_ID);

    expect(getExpandedTitles()).toEqual([]);
});

test.each(accordionTitles)(
    "Open and toggle the %s accordion",
    async (accordionName, stateName, title) => {
        renderBotDetails(IDLE_BOT_ID, { ...allClosed, [stateName]: true });
        expect(getExpandedTitles()).toEqual([title]);

        await userEvent.click(getSummary(title));
        expect(dispatch).toHaveBeenCalledTimes(1);
        expect(dispatch).toHaveBeenCalledWith({
            type: JaiaActions.CLICKED_BOT_ACCORDION,
            botAccordionName: accordionName,
        });
    },
);

test("Close the details panel", async () => {
    renderBotDetails(IDLE_BOT_ID);

    await userEvent.click(screen.getByText("⨯"));
    expect(dispatch).toHaveBeenCalledWith({ type: JaiaActions.CLOSED_DETAILS });
});
