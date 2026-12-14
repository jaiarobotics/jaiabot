import { useContext } from "react";
import { fromLonLat } from "ol/proj";
import { map } from "../../../openlayers/maps/map";
import { JaiaDispatchContext } from "../../../context/JaiaContext";
import { JaiaActions } from "../../../context/jaia-actions";
import Mission from "../../../data/mission_set/mission";
import { WaypointSections } from "../../../types/context-types";
import { snakeCaseToTitleCase } from "../../../utils/input";
import { distanceLabel, legDistance, legStart } from "../../../utils/mission-legs";
import { MissionTask_TaskType } from "@proto/jaiabot/messages/mission";

export default function RouteStops({ mission, editing }: { mission: Mission; editing: boolean }) {
    const dispatch = useContext(JaiaDispatchContext);
    const points = mission.getWaypoints();
    function select(waypointNum: number) {
        const { lon, lat } = points[waypointNum - 1].getLocation();
        const position = fromLonLat([lon, lat]);
        const pixel = map.getPixelFromCoordinate(position);
        const size = map.getSize();
        if (
            pixel &&
            size &&
            (pixel[0] < 32 || pixel[0] > size[0] - 60 || pixel[1] < 50 || pixel[1] > size[1] - 36)
        ) {
            map.getView().centerOn(position, size, [size[0] / 2, size[1] * 0.65]);
        }
        dispatch({
            type: JaiaActions.CLICKED_WAYPOINT,
            clickedWaypoint: { missionID: mission.getMissionID(), waypointNum, isMoveable: false },
            waypointSection: WaypointSections.TASK,
        });
    }
    if (!points.length) {
        return editing ? <p className="waypoint-hint">Tap the map to add a waypoint.</p> : null;
    }
    return (
        <details className="route-stops" open>
            <summary>Waypoints ({points.length})</summary>
            {editing && (
                <p className="waypoint-hint">
                    Tap the map to add a waypoint. Drag a pin to move it or tap to edit its task.
                </p>
            )}
            <div className="waypoint-list">
                {points.map((point, i) => {
                    const task = point.getTask().getType();
                    return (
                        <button
                            key={i}
                            disabled={point.getIsDetour()}
                            onClick={() => select(i + 1)}
                        >
                            <strong>{i + 1}</strong>
                            <span>
                                {point.getIsDetour()
                                    ? "Detour"
                                    : task === MissionTask_TaskType.NONE
                                      ? "No task"
                                      : snakeCaseToTitleCase(task)}
                            </span>
                            <small>
                                {i
                                    ? distanceLabel(
                                          legDistance(legStart(points[i - 1]), point.getLocation()),
                                      )
                                    : "Start"}
                            </small>
                        </button>
                    );
                })}
            </div>
        </details>
    );
}
