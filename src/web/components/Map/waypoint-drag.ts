import cloneDeep from "lodash/cloneDeep";
import PointerInteraction from "ol/interaction/Pointer";
import { fromLonLat, toLonLat } from "ol/proj";
import { MapBrowserEvent } from "ol";
import { GeographicCoordinate } from "@proto/jaiabot/messages/geographic_coordinate";
import Mission from "../../data/mission_set/mission";
import { map } from "../../openlayers/maps/map";
import { missionLayer } from "../../openlayers/layers/vector/mission-layer";
import { MapFeatureTypes } from "../../types/openlayers-types";
import { MAP_FEATURE_HIT_TOLERANCE } from "../../utils/constants";

export function waypointDrag(
    mission: Mission,
    preview: (route?: Mission) => void,
    move: (num: number, location: GeographicCoordinate) => void,
) {
    let drag:
        | { number: number; start: number[]; anchor: number[]; route: Mission; moved: boolean }
        | undefined;
    function destination(event: MapBrowserEvent) {
        const [x, y] = event.pixel;
        const [lon, lat] = toLonLat(
            map.getCoordinateFromPixel([
                drag.anchor[0] + x - drag.start[0],
                drag.anchor[1] + y - drag.start[1],
            ]),
        );
        return { lon, lat };
    }
    const interaction = new PointerInteraction({
        handleDownEvent(event) {
            if (
                (event.originalEvent as PointerEvent).button !== 0 ||
                event.activePointers?.length !== 1
            ) {
                return false;
            }
            const num = map.forEachFeatureAtPixel(
                event.pixel,
                (feature) => {
                    if (
                        feature.get("type") === MapFeatureTypes.WAYPOINT &&
                        feature.get("missionID") === mission.getMissionID() &&
                        !feature.get("isDetour")
                    ) {
                        return feature.get("waypointNum") as number;
                    }
                },
                {
                    layerFilter: (layer) => layer === missionLayer.getVectorLayer(),
                    hitTolerance: MAP_FEATURE_HIT_TOLERANCE,
                },
            );
            if (!num) return false;
            const { lon, lat } = mission.getWaypoint(num).getLocation();
            drag = {
                number: num,
                start: event.pixel,
                anchor: map.getPixelFromCoordinate(fromLonLat([lon, lat])),
                route: cloneDeep(mission),
                moved: false,
            };
            return true;
        },
        handleDragEvent(event) {
            if (!drag) return;
            if (event.activePointers?.length !== 1) {
                preview();
                drag = undefined;
                return;
            }
            drag.moved = true;
            drag.route.moveWaypoint(drag.number, destination(event));
            preview(drag.route);
        },
        handleUpEvent(event) {
            if (!drag) return false;
            const [x, y] = event.pixel;
            const [width, height] = map.getSize();
            const moved = drag.moved || Math.hypot(x - drag.start[0], y - drag.start[1]) > 7;
            if (moved) {
                event.preventDefault();
                preview();
                if (
                    event.originalEvent.type === "pointerup" &&
                    !event.activePointers?.length &&
                    x >= 0 &&
                    y >= 0 &&
                    x < width &&
                    y < height
                ) {
                    move(drag.number, destination(event));
                }
            }
            drag = undefined;
            return false;
        },
    });
    map.addInteraction(interaction);
    return () => {
        map.removeInteraction(interaction);
        if (drag?.moved) preview();
    };
}
