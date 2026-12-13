import cloneDeep from "lodash/cloneDeep";
import Mission from "../../data/mission_set/mission";
import { RoutingAction, RerouteOutcome } from "../../types/routing-types";
import { MissionTask_TaskType } from "@proto/jaiabot/messages/mission";
import { snakeCaseToTitleCase } from "../../utils/input";
import { legDistance, legStart } from "../../utils/mission-legs";
import { rerouteMission } from "../../utils/routing/reroute-mission";
import { ZoneGeometry } from "../../utils/routing/router";
import { getRouteWarnings } from "../../utils/routing/routing-status";

function legs(mission: Mission) {
    const points = mission.getWaypoints();
    return points.slice(1).map((point, index) => [legStart(points[index]), point.getLocation()]);
}

function distance(mission: Mission) {
    return legs(mission).reduce((sum, [a, b]) => sum + legDistance(a, b), 0);
}

export function previewRoute(mission: Mission, action: RoutingAction, geometry: ZoneGeometry) {
    const proposed = cloneDeep(mission);
    const missionID = mission.getMissionID();
    const outcome: RerouteOutcome =
        action === "reroute"
            ? rerouteMission(proposed, missionID, geometry)
            : { kind: "restored", missionID, ...proposed.restoreOriginalWaypoints() };
    const applicable = outcome.kind === "restored" || outcome.kind === "changed";
    const skipped = proposed.getOriginalWaypoints().flatMap((point, index) => {
        if (!point.getIsSuppressed()) return [];
        const type = point.getTask().getType();
        return [
            `#${index + 1} · ${type === MissionTask_TaskType.NONE ? "No task" : snakeCaseToTitleCase(type)}`,
        ];
    });
    return {
        missionID,
        outcome,
        applicable,
        skipped,
        before: distance(mission),
        after: distance(proposed),
        legs: applicable ? legs(proposed) : [],
        warnings: getRouteWarnings(proposed, undefined, geometry),
    };
}
