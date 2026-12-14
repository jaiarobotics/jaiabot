import { Feature } from "ol";
import { LineString, MultiPoint } from "ol/geom";
import { fromLonLat } from "ol/proj";
import { Circle, Fill, Stroke, Style } from "ol/style";
import type { InactiveMissionSet } from "../../../types/context-types";
import JaiaVectorLayer from "./jaia-vector-layer";
import Mission from "../../../data/mission_set/mission";
import { bots } from "../../../data/bots/bots";
import { missionSet } from "../../../data/mission_set/mission-set";
import { MissionTask_TaskType } from "@proto/jaiabot/messages/mission";
import { exclusionZoneSet } from "../../../data/exclusion_zones/exclusion-zone-set";
import { LayerTitles, LineType } from "../../../types/openlayers-types";
import { legStart } from "../../../utils/mission-legs";
import { constantHeadingParamsToLocation } from "../../../utils/conversions";
import { buildGhostMissions } from "../../../utils/ghost-missions";
import { buildZoneGeometry, isLocationBlocked, ZoneGeometry } from "../../../utils/routing/router";
import { layersZIndexes } from "../zindex";
import {
    generateWaypointFeature,
    generateWaypointLineFeature,
    generateMissionFlagFeature,
} from "../../features/waypoint-feature";

function referenceRoute(mission: Mission) {
    const line = [];
    const stops = [];
    for (const waypoint of mission.getWaypoints()) {
        const { lon, lat } = waypoint.getLocation();
        const point = fromLonLat([lon, lat]);
        stops.push(point);
        line.push(point);
        if (waypoint.getTask().getType() === MissionTask_TaskType.CONSTANT_HEADING) {
            const end = legStart(waypoint);
            line.push(fromLonLat([end.lon, end.lat]));
        }
    }
    const feature = new Feature(new LineString(line));
    const color = "#63528c";
    feature.setStyle([
        new Style({ stroke: new Stroke({ color, width: 3, lineDash: [7, 5] }) }),
        new Style({
            geometry: new MultiPoint(stops),
            image: new Circle({
                radius: 4,
                fill: new Fill({ color }),
                stroke: new Stroke({ color: "white", width: 1 }),
            }),
        }),
    ]);
    return feature;
}

class MissionLayer extends JaiaVectorLayer {
    private hidden = false;
    private references: Feature[] = [];

    setWorkspaceSets(sets: readonly InactiveMissionSet[] = [], hidden = false) {
        this.hidden = hidden;
        this.references = sets
            .filter((set) => !set.hidden)
            .flatMap((set) =>
                set.plan.missions
                    .filter(([, m]) => m.getWaypoints().length)
                    .map(([, m]) => referenceRoute(m)),
            );
        this.updateFeatures();
    }

    private compact = false;
    private dragPreview?: Mission;

    setDragPreview(route?: Mission) {
        this.dragPreview = route;
        this.updateFeatures();
    }

    setCompactMarkers(compact: boolean) {
        this.compact = compact;
        this.updateFeatures();
    }

    constructor(layerTitle: LayerTitles) {
        super(layerTitle, layersZIndexes.get(layerTitle));
        this.styleLayer(layerTitle);
    }

    /**
     * Adds a waypoint and connecting line (if needed) to the mission layer
     *
     * @param {Mission} mission Used to access waypoint and determine color of line segment
     * @param {number} waypointNum Positon of waypoint in mission sequence (to be displayed on icon)
     * @param {ZoneGeometry} [geometry] Zones that colour a waypoint inside them; none leaves it
     *     uncoloured
     * @returns {void}
     */
    buildMission(mission: Mission, waypointNum: number, geometry?: ZoneGeometry) {
        const waypoint = mission.getWaypoint(waypointNum);
        const source = this.getVectorLayer().getSource();

        // Add mission flag
        if (waypointNum === 1) {
            source.addFeature(
                generateMissionFlagFeature(waypoint.getLocation(), mission, this.compact),
            );
        }
        // Add connecting line
        else {
            const previousWaypoint = mission.getWaypoint(waypointNum - 1);
            source.addFeature(
                generateWaypointLineFeature(
                    legStart(previousWaypoint),
                    waypoint.getLocation(),
                    LineType.SOLID,
                    mission,
                    this.compact,
                ),
            );
        }

        // Add waypoint
        const isBlocked =
            geometry !== undefined && isLocationBlocked(waypoint.getLocation(), geometry);
        source.addFeature(
            generateWaypointFeature(
                waypoint.getLocation(),
                waypointNum,
                mission,
                isBlocked,
                this.compact,
            ),
        );

        // Add projected constant heading track
        if (waypoint.getTask().getType() === MissionTask_TaskType.CONSTANT_HEADING) {
            source.addFeature(
                generateWaypointLineFeature(
                    waypoint.getLocation(),
                    constantHeadingParamsToLocation(waypoint.getLocation(), waypoint.getTask()),
                    LineType.DASHED,
                    mission,
                ),
            );
        }
    }

    /**
     * Reconstructs mission layer with waypoints and line segments for all missions
     *
     * @returns {void}
     */
    updateFeatures() {
        const source = this.getVectorLayer().getSource();
        source.clear();
        if (this.references.length) source.addFeatures(this.references);
        if (this.hidden) return;

        const layerTitle = this.getVectorLayer().getProperties()["title"];

        let missions = missionSet.getMissions();
        let geometry: ZoneGeometry | undefined;
        if (layerTitle === LayerTitles.GHOST_MISSION_LAYER) {
            missions = buildGhostMissions(bots.getBots());
        } else {
            geometry = buildZoneGeometry(exclusionZoneSet.getZones());
        }

        for (const [missionID, stored] of missions) {
            const mission =
                this.dragPreview?.getMissionID() === missionID ? this.dragPreview : stored;
            for (const index of mission.getWaypoints().keys()) {
                this.buildMission(mission, index + 1, geometry);
            }
        }
    }

    /**
     * Applies a reduced opactiy to the ghost mission layee
     *
     * @param {LayerTitles} layerTitle Identifies mission layer type
     * @returns {void}
     */
    styleLayer(layerTitle: LayerTitles) {
        if (layerTitle === LayerTitles.GHOST_MISSION_LAYER) {
            this.getVectorLayer().setOpacity(0.5);
        }
    }
}

export const missionLayer = new MissionLayer(LayerTitles.MISSION_LAYER);
export const ghostMissionLayer = new MissionLayer(LayerTitles.GHOST_MISSION_LAYER);
