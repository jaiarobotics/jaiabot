import { byId } from "./domQuery.js";

const COLUMNS = [
    "Bot ID",
    "Mission State",
    "Latitude (°)",
    "Longitude (°)",
    "Distance (m)",
    "Depth (m)",
    "Ground Speed (m/s)",
    "Course Over Ground (°)",
    "Heading (°)",
    "Pitch (°)",
    "Roll (°)",
    "Temperature (℃)",
    "Salinity (PSU(ppt))",
    "Status Age (s)",
    "Command Age (s)",
];

function fixed(value, digits, missing = "?") {
    return typeof value === "number" && Number.isFinite(value) ? value.toFixed(digits) : missing;
}

// Cells are text, never markup, as the values come from the hub's status feed
function row(cellTag, values) {
    const tr = document.createElement("tr");
    for (const value of values) {
        const cell = document.createElement(cellTag);
        cell.textContent = value;
        tr.appendChild(cell);
    }
    return tr;
}

function loggingLabel(color, botIds, state) {
    const label = document.createElement("label");
    label.style.color = color;
    label.style.display = "inline-block";
    label.textContent =
        "Bots: " + botIds.map((id) => id + ", ").join("") + "Logging Status: " + state;
    return label;
}

// Updates the status element with a status response object
function updateStatus(status) {
    const bots = status["bots"];
    const hubs = status["hubs"];

    // For now we just handle one hub
    const hub = hubs[0];

    const rows = [row("th", COLUMNS)];
    const loggingBotIds = [];
    const notLoggingBotIds = [];

    let now_us = Date.now() * 1e3;

    for (const bot of Object.values(bots)) {
        // Alert user that data is not being logged
        if (
            bot.missionState == "PRE_DEPLOYMENT__IDLE" ||
            bot.missionState == "POST_DEPLOYMENT__IDLE"
        ) {
            notLoggingBotIds.push(bot.bot_id);
        } else {
            loggingBotIds.push(bot.bot_id);
        }

        const lastCommandTime = bot.last_command_time
            ? ((now_us - bot.last_command_time) / 1e6).toFixed(0)
            : "";

        rows.push(
            row("td", [
                String(bot.bot_id),
                String(bot.mission_state ?? ""),
                fixed(bot.location?.lat, 6, "❌"),
                fixed(bot.location?.lon, 6, "❌"),
                fixed(latlon_distance(bot.location, hub?.location), 1),
                fixed(bot.depth, 1),
                fixed(bot.speed?.over_ground, 1),
                fixed(bot.attitude?.course_over_ground, 1),
                fixed(bot.attitude?.heading, 1),
                fixed(bot.attitude?.pitch, 1),
                fixed(bot.attitude?.roll, 1),
                fixed(bot.temperature, 1),
                fixed(bot.salinity, 1),
                Math.max(0.0, bot.portalStatusAge / 1e6).toFixed(0),
                lastCommandTime,
            ]),
        );
    }

    const loggingUp = loggingLabel("black", loggingBotIds, "Logging");
    const loggingDown = loggingLabel("red", notLoggingBotIds, "Not Logging (Activate For Logging)");
    const isLogging = loggingBotIds.length > 0;
    const isNotLogging = notLoggingBotIds.length > 0;

    let loggingStatusNodes;
    if (isNotLogging && isLogging) {
        loggingStatusNodes = [loggingDown, document.createElement("br"), loggingUp];
    } else if (isNotLogging) {
        loggingStatusNodes = [loggingDown];
    } else {
        loggingStatusNodes = [loggingUp];
    }

    byId("loggingStatus").replaceChildren(...loggingStatusNodes);
    byId("statusTable").replaceChildren(...rows);
}

// Calculate xyz position of lat/lon point
function xyz(pt) {
    const deg = 3.14159265358 / 180.0;
    const r_e = 6.3781e6;
    return [
        r_e * Math.cos(pt.lon * deg) * Math.sin(pt.lat * deg),
        r_e * Math.sin(pt.lon * deg) * Math.sin(pt.lat * deg),
        r_e * Math.cos(pt.lat * deg),
    ];
}

// Calculate Euclidean distance
function distance(x, y) {
    return Math.sqrt((x[0] - y[0]) ** 2 + (x[1] - y[1]) ** 2 + (x[2] - y[2]) ** 2);
}

// Calculate distance between two lat/lon points
function latlon_distance(pt1, pt2) {
    if (!pt1 || !pt2) {
        return undefined;
    }

    const xyz1 = xyz(pt1);
    const xyz2 = xyz(pt2);
    return distance(xyz1, xyz2);
}

export { updateStatus };
