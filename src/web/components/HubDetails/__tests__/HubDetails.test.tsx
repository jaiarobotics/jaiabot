import { render, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";

import HubDetails from "../HubDetails";
import { JaiaContext, JaiaDispatchContext } from "../../../context/JaiaContext";
import { JaiaActions } from "../../../context/jaia-actions";
import { makeMutableState } from "../../../context/handlers/__tests__/handler-test-utils";

import { Hubs } from "../../../data/hubs/hubs";
import { jaiaGlobal } from "../../../data/jaia_global/jaia-global";

import { HubAccordionNames, HubAccordionStates } from "../../../types/context-types";
import { NodeTypes } from "../../../types/jaia-system-types";
import { CLOUD_HUB_ID, UNASSIGNED_ID } from "../../../utils/constants";

import { HealthState } from "@proto/goby/middleware/protobuf/coroner";
import { Warning } from "@proto/jaiabot/messages/health";
import { PortalHubStatus } from "@proto/jaiabot/messages/rest_api";

const reportingHubStatus: PortalHubStatus = {
    hub_status: {
        hub_id: 1,
        fleet_id: 7,
        health_state: HealthState.HEALTH__DEGRADED,
        warning: [Warning.WARNING__SYSTEM__CHRONY_NOT_SYNCHRONIZED],
        location: { lat: 41.6626, lon: -71.2731 },
        linux_hardware_status: {
            processor: { loads: { one_min: 0.5, five_min: 1.25, fifteen_min: 2 } },
            wifi: { link_quality_percentage: 81 },
        },
    },
    status_age: 12_000_000,
};

const silentHubStatus: PortalHubStatus = {
    hub_status: { hub_id: 2 },
    status_age: 40_000_000,
};

const cloudHubStatus: PortalHubStatus = {
    hub_status: { hub_id: CLOUD_HUB_ID },
    status_age: 0,
};

const allClosed: HubAccordionStates = {
    quickLook: false,
    commands: false,
    health: false,
    links: false,
};

const accordionTitles: [HubAccordionNames, keyof HubAccordionStates, string][] = [
    [HubAccordionNames.QUICKLOOK, "quickLook", "Quick Look"],
    [HubAccordionNames.COMMANDS, "commands", "Commands"],
    [HubAccordionNames.HEALTH, "health", "Health"],
    [HubAccordionNames.LINKS, "links", "Links"],
];

const dispatch = jest.fn();

function makeHubs(...statuses: PortalHubStatus[]) {
    const hubs = new Hubs();
    statuses.forEach((status) => hubs.setHub(status));
    return hubs;
}

function renderHubDetails(
    hubs = makeHubs(reportingHubStatus, silentHubStatus),
    selectedHubID = UNASSIGNED_ID,
    hubAccordionStates = allClosed,
) {
    jaiaGlobal.setSelectedNode({ type: NodeTypes.NONE, id: UNASSIGNED_ID });
    if (selectedHubID !== UNASSIGNED_ID) {
        jaiaGlobal.setSelectedNode({ type: NodeTypes.HUB, id: selectedHubID });
    }
    const context = { ...makeMutableState(), hubs, hubAccordionStates };
    return render(
        <JaiaContext.Provider value={context}>
            <JaiaDispatchContext.Provider value={dispatch}>
                <HubDetails />
            </JaiaDispatchContext.Provider>
        </JaiaContext.Provider>,
    );
}

beforeEach(() => dispatch.mockClear());

const OWN_ELEMENTS = [
    ".node-details",
    ".details-heading",
    ".title-bar",
    ".close-button",
    ".accordions-container",
    ".accordion-container",
    ".accordion-summary",
    ".MuiAccordionDetails-root",
    ".health-row",
    "h2",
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
            .filter(
                (className) =>
                    className === "MuiAccordionDetails-root" ||
                    (!className.startsWith("Mui") && !className.startsWith("css-")),
            )
            .map((className) => `.${className}`)
            .join("");
        const text = element.matches(".accordion-summary, h2") ? ` "${element.textContent}"` : "";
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
 * Reads the label, value and class name of each row of the Quick Look table
 *
 * @returns {string[][]} Label, value and class name of each row
 */
function getQuickLookRows() {
    const table = getAccordion("Quick Look").querySelector("table");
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
    const { container } = renderHubDetails();

    expect(getOutline(container)).toEqual([
        "div.node-details",
        "  div.details-heading",
        "    div.title-bar",
        '      h2 "Hub 1"',
        "      div.close-button",
        "  div#hub-details-accordions-container.accordions-container",
        "    div.accordion-container",
        '      button.accordion-summary "Quick Look"',
        "      div.MuiAccordionDetails-root",
        "        table",
        "    div.accordion-container",
        '      button.accordion-summary "Commands"',
        "      div.MuiAccordionDetails-root.accordion-details-buttons",
        "    div.accordion-container",
        '      button.accordion-summary "Health"',
        "      div.MuiAccordionDetails-root",
        "        div.health-row",
        "    div.accordion-container",
        '      button.accordion-summary "Links"',
        "      div.MuiAccordionDetails-root.accordion-details-buttons",
    ]);
});

test("Render the Quick Look of a reporting Hub", () => {
    renderHubDetails();

    expect(getQuickLookRows()).toEqual([
        ["System Time (UTC)", "", ""],
        ["Latitude", "41.66260° N", ""],
        ["Longitude", "71.27310° W", ""],
        ["Status Age", "12.0 s", "health-state-degraded"],
        ["CPU Load Average (1 min)", "0.50", ""],
        ["CPU Load Average (5 min)", "1.25", ""],
        ["CPU Load Average (15 min)", "2.00", ""],
        ["Wi-Fi Link Quality", "81%", ""],
    ]);
    expect(screen.getByText("WARNING__SYSTEM__CHRONY_NOT_SYNCHRONIZED")).toBeInTheDocument();
});

test("Render the Quick Look of a Hub that has stopped reporting", () => {
    renderHubDetails(makeHubs(silentHubStatus));

    const rows = getQuickLookRows();
    expect(rows[1]).toEqual(["Latitude", "N/A", ""]);
    expect(rows[3]).toEqual(["Status Age", "40.0 s", "health-state-failed"]);
    expect(rows[4]).toEqual(["CPU Load Average (1 min)", "N/A", ""]);
});

test("Show the selected Hub, or the first Hub when no Hub is selected", () => {
    renderHubDetails(makeHubs(reportingHubStatus, silentHubStatus), 2);
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Hub 2");
});

test("Name the CloudHub", () => {
    renderHubDetails(makeHubs(cloudHubStatus));
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Hub Cloud");
});

test("Render the command buttons", () => {
    renderHubDetails();

    const commands = within(getAccordion("Commands"));
    for (const label of ["shutdown-hub", "reboot-hub", "restart-services-hub"]) {
        expect(commands.getByLabelText(label)).toBeInTheDocument();
    }
});

test("Open each link in a new tab", async () => {
    const open = jest.spyOn(window, "open").mockImplementation(() => null);
    renderHubDetails();

    for (const title of ["JDV", "Router", "Upgrade"]) {
        await userEvent.click(within(getAccordion("Links")).getByTitle(title));
    }

    expect(open.mock.calls).toEqual([
        ["jdv/", "_blank"],
        ["http://10.23.7.1", "_blank"],
        ["jcu/", "_blank"],
    ]);
    open.mockRestore();
});

test("Render nothing without a Hub", () => {
    expect(renderHubDetails(new Hubs()).container).toBeEmptyDOMElement();
});

test("Render every accordion closed when no accordion state is set", () => {
    renderHubDetails();

    expect(getExpandedTitles()).toEqual([]);
});

test.each(accordionTitles)(
    "Open and toggle the %s accordion",
    async (accordionName, stateName, title) => {
        renderHubDetails(undefined, undefined, { ...allClosed, [stateName]: true });
        expect(getExpandedTitles()).toEqual([title]);

        await userEvent.click(getSummary(title));
        expect(dispatch).toHaveBeenCalledTimes(1);
        expect(dispatch).toHaveBeenCalledWith({
            type: JaiaActions.CLICKED_HUB_ACCORDION,
            hubAccordionName: accordionName,
        });
    },
);

test("Close the details panel", async () => {
    renderHubDetails();

    await userEvent.click(screen.getByText("⨯"));
    expect(dispatch).toHaveBeenCalledWith({ type: JaiaActions.CLOSED_DETAILS });
});
