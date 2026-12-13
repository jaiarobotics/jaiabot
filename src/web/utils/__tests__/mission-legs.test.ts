import { distanceLabel, legDistance, legStart } from "../mission-legs";
import { MissionTask_TaskType } from "@proto/jaiabot/messages/mission";
import Mission from "../../data/mission_set/mission";
import { constantHeadingParamsToLocation } from "../conversions";

test("leg labels use ground distance and switch to kilometers on longer legs", () => {
    const origin = { lat: 60, lon: 0 };
    expect(distanceLabel(legDistance(origin, { lat: 60, lon: 0.01 }))).toBe("556 m");
    expect(distanceLabel(legDistance(origin, { lat: 60, lon: 0.1 }))).toBe("5.56 km");
});

test("the transit leg starts where the previous constant heading task ends", () => {
    const mission = new Mission();
    mission.addWaypoint({ lat: 41, lon: -71 });
    const first = mission.getWaypoint(1);
    expect(legStart(first)).toEqual(first.getLocation());
    first.getTask().setType(MissionTask_TaskType.CONSTANT_HEADING);
    expect(legStart(first)).toEqual(
        constantHeadingParamsToLocation(first.getLocation(), first.getTask()),
    );
});
