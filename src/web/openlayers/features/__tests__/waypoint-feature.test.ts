import { Circle, Icon, Style } from "ol/style";
import { fromLonLat } from "ol/proj";
import { MissionTask_TaskType } from "@proto/jaiabot/messages/mission";
import { jaiaGlobal } from "../../../data/jaia_global/jaia-global";
import Mission from "../../../data/mission_set/mission";
import { generateMissionFlagFeature, generateWaypointFeature } from "../waypoint-feature";
import { ghostMissionFromPlan } from "../../../utils/ghost-missions";
import { MapFeatureTypes } from "../../../types/openlayers-types";

const location = { lat: 41.66, lon: -71.27 };

function makeMission(missionID: number) {
    const mission = new Mission();
    mission.setMissionID(missionID);
    mission.addWaypoint(location);
    return mission;
}

const ghostMission = ghostMissionFromPlan(3, { goal: [{ location }] });

function flagLabel(mission: Mission) {
    const style = generateMissionFlagFeature(location, mission).getStyle() as Style;
    return style.getText().getText();
}

describe("mission flag", () => {
    test("shows the mission number on a mission", () => {
        expect(flagLabel(makeMission(5))).toBe("M5");
    });

    test("shows the bot ID on a ghost", () => {
        expect(flagLabel(ghostMission)).toBe("B3");
    });
});

describe("waypoint feature", () => {
    test("a mission's waypoint responds to clicks", () => {
        const feature = generateWaypointFeature(location, 1, makeMission(5));

        expect(feature.get("type")).toBe(MapFeatureTypes.WAYPOINT);
        expect(feature.get("missionID")).toBe(5);
    });

    test("a ghost's waypoint does not respond to clicks", () => {
        const feature = generateWaypointFeature(location, 1, ghostMission);

        expect(feature.get("type")).toBeUndefined();
        expect(feature.get("missionID")).toBeUndefined();
    });
});

test("dense waypoint markers regain numbers when zoomed in and keep their hit target", () => {
    const mission = makeMission(32);
    mission.addWaypoint({ lat: 41.6601, lon: -71.27 });
    const pin = generateWaypointFeature(location, 1, mission, false, true);
    const style = pin.getStyleFunction();
    expect((style(pin, 2) as Style).getText()).toBeNull();
    expect((style(pin, 0.1) as Style).getText().getText()).toBe("1");
    expect(pin.get("type")).toBe(MapFeatureTypes.WAYPOINT);
    expect(pin.get("waypointNum")).toBe(1);
});

describe("workspace marker spacing", () => {
    const neighbor = { lat: location.lat, lon: location.lon + 0.001 };
    function makeRoute() {
        const mission = makeMission(5);
        mission.addWaypoint(neighbor);
        return mission;
    }

    function markers(mission: Mission) {
        const spacing =
            fromLonLat([neighbor.lon, neighbor.lat])[0] -
            fromLonLat([location.lon, location.lat])[0];
        const pin = generateWaypointFeature(location, 1, mission, false, true);
        const flag = generateMissionFlagFeature(location, mission, true);
        function styleAt(feature: typeof pin, pixels: number) {
            const result = feature.getStyleFunction()(feature, spacing / pixels);
            if (!result) throw new Error("Missing marker style");
            return Array.isArray(result) ? result[0] : result;
        }
        return (pixels: number) => ({
            pin: styleAt(pin, pixels),
            flag: styleAt(flag, pixels),
        });
    }

    test("keeps numbers at 34 pixels, then attaches the flag to a small pin and finally a dot", () => {
        const at = markers(makeRoute());
        const full = at(34);
        expect(full.pin.getText().getText()).toBe("1");
        expect(full.flag.getImage().getDisplacement()).toEqual([0, 32]);

        const mini = at(17);
        expect(mini.pin.getImage()).toBeInstanceOf(Icon);
        expect(mini.pin.getText()).toBeNull();
        expect(mini.flag.getImage().getDisplacement()).toEqual([
            0,
            32 * Number(mini.pin.getImage().getScale()),
        ]);
        expect(mini.flag.getText().getText()).toBe("M5");

        const dense = at(8);
        const dot = dense.pin.getImage() as Circle;
        expect(dot).toBeInstanceOf(Circle);
        expect(dense.flag.getImage().getDisplacement()).toEqual([0, dot.getRadius()]);
        expect(dense.flag.getText().getOffsetY() - mini.flag.getText().getOffsetY()).toBeCloseTo(
            14 - dot.getRadius(),
        );
        expect(at(34).flag).toBe(full.flag);
    });

    test("the selected first waypoint retains its task pin and flag height at every zoom", () => {
        const mission = makeRoute();
        mission.getWaypoint(1).getTask().setType(MissionTask_TaskType.DIVE);
        const at = markers(mission);
        expect(at(34).flag.getImage().getDisplacement()).toEqual([0, 48]);
        expect(at(17).flag.getImage().getDisplacement()).toEqual([0, 14]);
        jaiaGlobal.setSelectedWaypoint({ missionID: 5, waypointNum: 1, isMoveable: false });
        try {
            const selected = markers(mission)(8);
            expect(selected.pin.getText().getText()).toBe("1");
            expect(selected.flag.getImage().getDisplacement()).toEqual([0, 48]);
        } finally {
            jaiaGlobal.resetSelectedWaypoint();
        }
    });
});
