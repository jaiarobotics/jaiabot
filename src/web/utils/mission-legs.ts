import { getDistance } from "ol/sphere";
import { GeographicCoordinate } from "@proto/jaiabot/messages/geographic_coordinate";
import { MissionTask_TaskType } from "@proto/jaiabot/messages/mission";
import Waypoint from "../data/waypoints/waypoint";
import { constantHeadingParamsToLocation } from "./conversions";

export function legStart(waypoint: Waypoint, location = waypoint.getLocation()) {
    return waypoint.getTask().getType() === MissionTask_TaskType.CONSTANT_HEADING
        ? constantHeadingParamsToLocation(location, waypoint.getTask())
        : location;
}

export function legDistance(start: GeographicCoordinate, end: GeographicCoordinate) {
    return getDistance([start.lon, start.lat], [end.lon, end.lat]);
}

export function distanceLabel(meters: number) {
    return meters >= 1000 ? (meters / 1000).toFixed(2) + " km" : Math.round(meters) + " m";
}
