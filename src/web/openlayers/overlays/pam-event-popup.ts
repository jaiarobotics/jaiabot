import { Feature, Overlay } from "ol";
import { Point } from "ol/geom";

import { map } from "../maps/map";
import { PamEventReport } from "@proto/jaiabot/messages/jaia_dccl";
import { pamEventTime } from "../../data/pam_events/pam-events";

import "./pam-event-popup.less";

let popup: Overlay | undefined;

/**
 * Shows the details of the PAM event marker clicked
 *
 * @param {Feature} feature PAM event marker
 * @returns {void}
 */
export function showPamEventPopup(feature: Feature) {
    closePamEventPopup();
    const event: PamEventReport = feature.get("pamEvent");
    const element = document.createElement("div");
    element.className = "pam-event-popup";
    const lines = [
        `Bot ${event.bot_id} heard a sound`,
        pamEventTime(event),
        `${event.peak_excess.toFixed(1)} dB above the background`,
        event.transient
            ? "Short, like a knock"
            : `Lasted ${event.duration.toFixed(event.duration < 10 ? 2 : 0)} s`,
        `Peak ${event.peak_level.toFixed(1)} dB re full scale`,
    ];
    for (const [i, line] of lines.entries()) {
        const row = document.createElement(i === 0 ? "b" : "div");
        row.textContent = line;
        element.appendChild(row);
    }
    popup = new Overlay({
        element,
        position: (feature.getGeometry() as Point).getCoordinates(),
        positioning: "bottom-center",
        offset: [0, -14],
    });
    map.addOverlay(popup);
}

export function closePamEventPopup() {
    if (popup) {
        map.removeOverlay(popup);
        popup = undefined;
    }
}

document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
        closePamEventPopup();
    }
});
