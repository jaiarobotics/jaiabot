import { Feature, Overlay } from "ol";
import { Coordinate } from "ol/coordinate";

import JaiaMap from "../JaiaMap";
import OpenFileDialog from "../OpenFileDialog";
import { LogTaskPacket } from "../../shared/LogMessages";

jest.mock("../OpenFileDialog");

const MARKUP = '<img src="x" onerror="window.injected = true">';

const DRIFT = {
    drift_duration: 60,
    estimated_drift: { speed: 0.456, heading: 123.45 },
    start_location: { lat: 41.5, lon: -71.3 },
    end_location: { lat: 41.501, lon: -71.301 },
    significant_wave_height: 0.4,
};

function makeDivePacket(overrides: object = {}, diveOverrides: object = {}): LogTaskPacket {
    return {
        _scheme_: 1,
        _utime_: 1_700_000_000_000_000,
        bot_id: 3,
        start_time: "1700000000000000",
        end_time: "1700000060000000",
        type: "DIVE",
        dive: {
            depth_achieved: 12.345,
            dive_rate: 0.5,
            bottom_dive: true,
            duration_to_acquire_gps: 7.25,
            start_location: { lat: 41.5, lon: -71.3 },
            ...diveOverrides,
        },
        drift: DRIFT,
        ...overrides,
    } as unknown as LogTaskPacket;
}

function makeDriftPacket(overrides: object = {}): LogTaskPacket {
    return {
        _scheme_: 1,
        _utime_: 1_700_000_000_000_000,
        bot_id: 4,
        start_time: "1700000000000000",
        end_time: "1700000060000000",
        type: "SURFACE_DRIFT",
        drift: DRIFT,
        ...overrides,
    } as unknown as LogTaskPacket;
}

function openPopup(jaiaMap: JaiaMap, feature: Feature): HTMLElement {
    const map = jaiaMap.getMap();
    let overlay: Overlay;
    jest.spyOn(map, "getPixelFromCoordinate").mockReturnValue([0, 0]);
    jest.spyOn(map, "getCoordinateFromPixel").mockReturnValue([0, 0] as Coordinate);
    jest.spyOn(map, "addOverlay").mockImplementation((added) => {
        overlay = added;
    });
    feature.get("onclick")({ coordinate: [0, 0] });
    return overlay.getElement();
}

function popupRows(popup: HTMLElement) {
    const rows: { [header: string]: string } = {};
    popup.querySelectorAll("tr").forEach((row) => {
        rows[row.querySelector("th").textContent] = row.querySelector("td").textContent;
    });
    return rows;
}

function divePopup(jaiaMap: JaiaMap, taskPacket: LogTaskPacket) {
    jaiaMap.updateWithTaskPackets([taskPacket]);
    return openPopup(jaiaMap, jaiaMap.divePacketLayer.getSource().getFeatures()[0]);
}

function driftPopup(jaiaMap: JaiaMap, taskPacket: LogTaskPacket) {
    jaiaMap.updateWithTaskPackets([taskPacket]);
    return openPopup(jaiaMap, jaiaMap.driftPacketLayer.getSource().getFeatures()[0]);
}

// jsdom's Blob has no arrayBuffer()
Blob.prototype.arrayBuffer ??= function (this: Blob) {
    return new Promise<ArrayBuffer>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.readAsArrayBuffer(this);
    });
};

describe("JaiaMap", () => {
    let jaiaMap: JaiaMap;

    beforeEach(() => {
        document.body.innerHTML = '<div id="map"></div><div id="layerSwitcher"></div>';
        jaiaMap = new JaiaMap("map");
    });

    describe("task packet popups", () => {
        test("dive popup shows a normal task packet as before", () => {
            const popup = divePopup(jaiaMap, makeDivePacket());

            expect(popup.querySelector("h3").textContent).toBe("Dive");
            expect(popupRows(popup)).toEqual({
                "Bot ID": "3",
                Depth: "12.35 m",
                "Bottom Dive": "Yes",
                "Dive Rate": "0.50 m/s",
                "Duration To Acquire GPS Lock": "7.3 s",
            });
        });

        test("drift popup shows a normal task packet as before", () => {
            const popup = driftPopup(jaiaMap, makeDriftPacket());

            expect(popup.querySelector("h3").textContent).toBe("Drift");
            expect(popupRows(popup)).toEqual({
                "Bot ID": "4",
                Speed: "0.46 m/s",
                Direction: "123.5 deg",
                "Significant Wave Height (Beta)": "0.4 m",
            });
        });

        test("dive popup shows markup in a task packet as text", () => {
            const popup = divePopup(jaiaMap, makeDivePacket({ bot_id: MARKUP }));

            expect(popup.querySelector("img")).toBeNull();
            expect(popup.querySelector("[onerror]")).toBeNull();
            expect(popupRows(popup)["Bot ID"]).toBe(MARKUP);
        });

        test("drift popup shows markup in a task packet as text", () => {
            const popup = driftPopup(jaiaMap, makeDriftPacket({ bot_id: MARKUP }));

            expect(popup.querySelector("img")).toBeNull();
            expect(popup.querySelector("[onerror]")).toBeNull();
            expect(popupRows(popup)["Bot ID"]).toBe(MARKUP);
        });

        test("dive popup shows a non-numeric value in a numeric field as unknown", () => {
            const popup = divePopup(
                jaiaMap,
                makeDivePacket({}, { duration_to_acquire_gps: MARKUP }),
            );

            expect(popup.querySelector("img")).toBeNull();
            expect(popupRows(popup)["Duration To Acquire GPS Lock"]).toBe("? s");
        });
    });

    describe("bot and path popups", () => {
        const T = 1_700_000_000_000_000;

        function tableCells(popup: HTMLElement) {
            return Array.from(popup.querySelectorAll("tr")).map((row) =>
                Array.from(row.children).map((cell) => cell.textContent),
            );
        }

        test("bot popup shows a normal bot as before", () => {
            jaiaMap.botIdToMapSeries = { "5": [[T, 41.5, -71.3, 90.04, 181.26, 45]] };
            jaiaMap.updateBotMarkers(T);
            const popup = openPopup(jaiaMap, jaiaMap.botVectorSource.getFeatures()[0]);

            expect(popup.querySelector("h3").textContent).toBe("Bot 5");
            expect(tableCells(popup)).toEqual([
                ["", "Heading", "90.0", "deg"],
                ["", "Desired Heading", "45.0", "deg"],
                ["", "Course Over Ground", "181.3", "deg"],
            ]);
            expect(
                Array.from(popup.querySelectorAll("img")).map((img) => img.getAttribute("src")),
            ).toEqual(["headingIcon.svg", "courseOverGroundIcon.svg"]);
        });

        test("bot popup shows a non-numeric heading as unknown", () => {
            jaiaMap.botIdToMapSeries = {
                "5": [[T, 41.5, -71.3, MARKUP, 181.26]] as unknown as number[][],
            };
            jaiaMap.updateBotMarkers(T);
            const popup = openPopup(jaiaMap, jaiaMap.botVectorSource.getFeatures()[0]);

            expect(popup.querySelector("[onerror]")).toBeNull();
            expect(tableCells(popup)[0]).toEqual(["", "Heading", "?", "deg"]);
        });

        test("path start marker popup shows the start point as before", () => {
            jaiaMap.botIdToMapSeries = {
                "5": [
                    [T, 41.5, -71.3],
                    [T + 1e6, 41.6, -71.4],
                ],
            };
            jaiaMap.updatePath();
            const start = jaiaMap.botPathVectorSource
                .getFeatures()
                .find((f) => f.get("name") === "Start");
            const popup = openPopup(jaiaMap, start);

            expect(popup.id).toBe("markerPopup");
            expect(popup.querySelector("#title").textContent).toBe("Start");
            expect(popup.querySelector("#time").textContent).toMatch(/^Time: .*2023/);
            expect(popup.querySelector("#lon").textContent).toBe("Longitude: -71.3");
            expect(popup.querySelector("#lat").textContent).toBe("Latitude: 41.5");
        });
    });

    describe("importKmx", () => {
        const KML =
            '<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document></Document></kml>';

        async function importFile(name: string) {
            const file = { name, text: () => Promise.resolve(KML) };
            jest.mocked(OpenFileDialog).mockResolvedValue({
                length: 1,
                item: () => file,
            } as unknown as FileList);
            await jaiaMap.importKmx();
            return document.getElementById("layerSwitcher");
        }

        function layerLabels(panel: HTMLElement) {
            return Array.from(panel.querySelectorAll("label")).map((label) => label.textContent);
        }

        test("lists an imported file under its name", async () => {
            const panel = await importFile("survey.kml");

            expect(layerLabels(panel)).toContain("survey.kml");
        });

        test("lists a file name containing markup as text", async () => {
            const name = `${MARKUP}.kml`;
            const panel = await importFile(name);

            expect(panel.querySelector("img")).toBeNull();
            expect(panel.querySelector("[onerror]")).toBeNull();
            expect(layerLabels(panel)).toContain(name);
        });
    });
});
