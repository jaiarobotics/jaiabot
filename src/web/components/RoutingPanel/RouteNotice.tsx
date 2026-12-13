import { useContext } from "react";
import { JaiaContext, JaiaDispatchContext } from "../../context/JaiaContext";
import { JaiaActions } from "../../context/jaia-actions";
import { ButtonNames, ButtonTypes } from "../../types/context-types";
import { buildZoneGeometry } from "../../utils/routing/router";
import { getRoutingLevel, RoutingLevel } from "../../utils/routing/routing-status";

export default function RouteNotice({ levels }: { levels?: ReadonlyMap<number, RoutingLevel> }) {
    const context = useContext(JaiaContext);
    const dispatch = useContext(JaiaDispatchContext);
    const missions = [...context.missionSet.getMissions().values()];
    const zones = context.exclusionZoneSet.getZones();
    if (!zones.size && !missions.some((mission) => mission.isRerouted())) return null;
    const geometry = !levels && buildZoneGeometry(zones);
    const conflicts = missions.filter(
        (mission) =>
            (levels ? levels.get(mission.getMissionID()) : getRoutingLevel(mission, geometry)) ===
            RoutingLevel.CROSSES_ZONE,
    );
    const hasRoute = missions.some((mission) => mission.getOriginalWaypoints().length);
    if (!hasRoute) return <p className="edit-hint">Obstacle zones on map · {zones.size}</p>;
    return (
        <button
            className="route-notice"
            data-conflict={conflicts.length > 0}
            onClick={() =>
                dispatch({
                    type: JaiaActions.CLICKED_BUTTON,
                    buttonType: ButtonTypes.MAP_MODE,
                    buttonName: ButtonNames.ROUTING_PANEL,
                    routingTarget: { kind: "missionSet" },
                })
            }
        >
            <span>
                {conflicts.length
                    ? `Zone conflict · ${conflicts.map((m) => "Mission " + m.getMissionID()).join(", ")}`
                    : "Routes and detours"}
            </span>
            <strong>Review ›</strong>
        </button>
    );
}
