import * as turf from "@turf/turf";
import { Feature } from "ol";
import { LineString } from "ol/geom";
import { DrawEvent } from "ol/interaction/Draw";
import { fromLonLat, toLonLat } from "ol/proj";

import { gridLayer } from "../vector/grid-layer";
import { gridPlan, GridPlanningStates } from "../../../data/survey_planner/grid-plan";
import { MissionTask_TaskType } from "@proto/jaiabot/messages/mission";
import { GeographicCoordinate } from "@proto/jaiabot/messages/geographic_coordinate";

const options = { units: "meters" as const };
const START: GeographicCoordinate = { lat: 41.66, lon: -71.27 };

/**
 * Drags a survey center line due east from START through the grid layer's draw interaction
 *
 * @param {number} lengthMeters Length of the center line in meters
 * @returns {void}
 */
function drawCenterLineEast(lengthMeters: number) {
    const [endLon, endLat] = turf.destination([START.lon, START.lat], lengthMeters, 90, options)
        .geometry.coordinates;
    const drag = new Feature(new LineString([fromLonLat([START.lon, START.lat])]));
    gridLayer.createDrawInteraction().dispatchEvent(new DrawEvent("drawstart", drag));
    drag.getGeometry().appendCoordinate(fromLonLat([endLon, endLat]));
}

/**
 * Finds the location a given distance along the grid layer's center line
 *
 * @param {number} distanceMeters Distance from the start of the center line in meters
 * @returns {GeographicCoordinate} Location on the center line
 */
function alongCenterLine(distanceMeters: number): GeographicCoordinate {
    const [lon, lat] = turf.along(gridLayer.getCenterLine(), distanceMeters, options).geometry
        .coordinates;
    return { lat, lon };
}

/**
 * Sets the grid plan's lane count, Bot count and point spacing, and the per-lane waypoint cap
 * that follows from them
 *
 * @param {number} numOfLanes Number of lanes
 * @param {number} numOfBots Number of Bots
 * @param {number} pointSpacing Distance between survey points in meters
 * @returns {void}
 */
function setUpGrid(numOfLanes: number, numOfBots: number, pointSpacing: number) {
    gridPlan.setNumOfLanes(numOfLanes);
    gridPlan.setNumOfBots(numOfBots);
    gridPlan.calculateMaxPointsPerLane();
    gridPlan.setPointSpacing(pointSpacing);
}

/**
 * Measures the distance from a location to the nearest start of a line on the grid layer
 *
 * @param {GeographicCoordinate} location Location to measure from
 * @returns {number} Distance in meters
 */
function distanceToNearestLineStart(location: GeographicCoordinate) {
    const distances = gridLayer
        .getVectorLayer()
        .getSource()
        .getFeatures()
        .map((feature) => feature.getGeometry())
        .filter((geometry): geometry is LineString => geometry instanceof LineString)
        .map((line) =>
            turf.distance(
                [location.lon, location.lat],
                toLonLat(line.getFirstCoordinate()),
                options,
            ),
        );
    return Math.min(...distances);
}

/**
 * Expects two locations to match to 7 decimal places of latitude and longitude
 *
 * @param {GeographicCoordinate} actual Location under test
 * @param {GeographicCoordinate} expected Location it should match
 * @returns {void}
 */
function expectCloseTo(actual: GeographicCoordinate, expected: GeographicCoordinate) {
    expect(actual.lat).toBeCloseTo(expected.lat, 7);
    expect(actual.lon).toBeCloseTo(expected.lon, 7);
}

describe("GridLayer final point on the center line", () => {
    beforeEach(() => {
        gridPlan.reset();
        gridLayer.reset();
    });

    afterEach(() => jest.restoreAllMocks());

    test("is the last survey point when the lane reaches the per-lane waypoint cap", () => {
        setUpGrid(1, 1, 10);
        drawCenterLineEast(2000);
        expect(gridPlan.getMaxWaypointsPerLane()).toBe(78);

        // 78 points 10 m apart end 770 m along the centerline, well short of its 2 km end
        expectCloseTo(gridLayer.getFinalPointCenterLine(), alongCenterLine(770));
    });

    test("is the last survey point when the lane is shorter than the cap allows", () => {
        setUpGrid(1, 1, 10);
        drawCenterLineEast(495);

        expectCloseTo(gridLayer.getFinalPointCenterLine(), alongCenterLine(490));
    });

    test("places no more points than the cap on a very long center line", () => {
        setUpGrid(1, 1, 1);
        drawCenterLineEast(1_000_000);
        const along = jest.spyOn(turf, "along");

        gridLayer.getFinalPointCenterLine();

        expect(along).toHaveBeenCalledTimes(78);
    });
});

describe("GridLayer projections from a lane that reaches the per-lane waypoint cap", () => {
    beforeEach(() => {
        gridPlan.reset();
        gridLayer.reset();
        setUpGrid(1, 1, 10);
        expect(gridPlan.getMaxWaypointsPerLane()).toBe(78);
    });

    test("draws the end task's constant heading line from the last survey point", () => {
        gridPlan.getEndTask().setType(MissionTask_TaskType.CONSTANT_HEADING);
        drawCenterLineEast(2000);

        expect(distanceToNearestLineStart(alongCenterLine(770))).toBeLessThan(0.01);
    });

    test("draws the safety return line from the last survey point", () => {
        gridPlan.setState(GridPlanningStates.ACCEPTING_SRP);
        drawCenterLineEast(2000);

        expect(distanceToNearestLineStart(alongCenterLine(770))).toBeLessThan(0.01);
    });
});
