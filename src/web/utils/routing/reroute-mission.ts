import Mission from "../../data/mission_set/mission";
import { RerouteOutcome } from "../../types/routing-types";
import { autoRoute, ZoneGeometry } from "./router";

export function rerouteMission(
    mission: Mission,
    missionID: number,
    geometry: ZoneGeometry,
): RerouteOutcome {
    const originals = mission.getOriginalWaypoints();
    const routing = autoRoute(
        originals.map((waypoint) => waypoint.getLocation()),
        geometry,
    );
    if (routing.kind === "noRoute") {
        const [from, to] = routing.leg.map((num) => mission.getWaypointNum(originals[num - 1]));
        return { missionID, kind: "noRoute", leg: from && to ? [from, to] : undefined };
    }
    if (routing.kind !== "routed") return { missionID, ...routing };
    return { missionID, ...mission.reroute(routing.steps) };
}
