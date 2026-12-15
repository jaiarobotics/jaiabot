import { updateStatus } from "../updateStatus.js";

const MARKUP = '<img src=x onerror="window.pwned=1">';

function status(bots, hubLocation = { lat: 41.5, lon: -71.3 }) {
    return { bots, hubs: [{ location: hubLocation }] };
}

function cells(rowIndex) {
    const row = document.getElementById("statusTable").querySelectorAll("tr")[rowIndex];
    return [...row.children].map((cell) => cell.textContent);
}

beforeEach(() => {
    document.body.innerHTML = '<div id="loggingStatus"></div><table id="statusTable"></table>';
});

test("bot fields are shown as text, never parsed as markup", () => {
    updateStatus(status({ 1: { bot_id: MARKUP, mission_state: MARKUP, missionState: MARKUP } }));

    const table = document.getElementById("statusTable");
    const logging = document.getElementById("loggingStatus");
    expect(table.querySelector("img")).toBeNull();
    expect(logging.querySelector("img")).toBeNull();
    expect(cells(1).slice(0, 2)).toEqual([MARKUP, MARKUP]);
    expect(logging.textContent).toContain(MARKUP);
});

test("every row has a cell for each heading", () => {
    updateStatus(
        status({
            1: {
                bot_id: 1,
                mission_state: "IN_MISSION__UNDERWAY__MOVEMENT__TRANSIT",
                location: { lat: 41.501, lon: -71.3 },
                depth: 0,
                speed: { over_ground: 1.25 },
                attitude: { course_over_ground: 90, heading: 91, pitch: -2, roll: 3 },
                temperature: 12.34,
                salinity: 30,
                portalStatusAge: 2.4e6,
            },
        }),
    );

    expect(cells(0)).toHaveLength(cells(1).length);
    const row = cells(1);
    expect(row[0]).toBe("1");
    expect(row[2]).toBe("41.501000");
    expect(row[4]).toMatch(/^1\d\d\.\d$/);
    expect(row[5]).toBe("0.0");
    expect(row[13]).toBe("2");
});

test("missing values show as unknown, including the distance", () => {
    updateStatus(status({ 1: { bot_id: 1, portalStatusAge: 0 } }, undefined));

    const row = cells(1);
    expect(row[2]).toBe("❌");
    expect(row[3]).toBe("❌");
    expect(row[4]).toBe("?");
    expect(row.slice(5, 13)).toEqual(Array(8).fill("?"));
});

test("logging status lists the bots by whether they are logging", () => {
    updateStatus(
        status({
            1: { bot_id: 1, missionState: "PRE_DEPLOYMENT__IDLE" },
            2: { bot_id: 2, missionState: "IN_MISSION__UNDERWAY__MOVEMENT__TRANSIT" },
        }),
    );

    const labels = document.getElementById("loggingStatus").querySelectorAll("label");
    expect([...labels].map((label) => label.textContent)).toEqual([
        "Bots: 1, Logging Status: Not Logging (Activate For Logging)",
        "Bots: 2, Logging Status: Logging",
    ]);
    expect(labels[0].style.color).toBe("red");
});
