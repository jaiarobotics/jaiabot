import { Coordinate } from "ol/coordinate";
import { Extent } from "ol/extent";
import { TileCoord } from "ol/tilecoord";

export interface ZoomTileRange {
    zoom: number;
    xRange: [number, number];
    yRange: [number, number];
}

type TileCoordForCoordAndZ = (coordinate: Coordinate, zoom: number) => TileCoord;

/**
 * Orders two tile indices numerically
 *
 * @param {number} a One end of the range
 * @param {number} b Other end of the range
 * @returns {[number, number]} The range from low to high
 */
export function sortedRange(a: number, b: number): [number, number] {
    return a <= b ? [a, b] : [b, a];
}

/**
 * Finds the tiles that cover an extent at each zoom level
 *
 * @param {Extent} extent Area of interest in the tile grid's projection
 * @param {number} maxZoom Deepest zoom level to include
 * @param {TileCoordForCoordAndZ} tileCoordForCoordAndZ Looks up the tile holding a coordinate
 * @returns {ZoomTileRange[]} One range of tile indices per zoom level
 */
export function zoomTileRanges(
    extent: Extent,
    maxZoom: number,
    tileCoordForCoordAndZ: TileCoordForCoordAndZ,
): ZoomTileRange[] {
    const ranges: ZoomTileRange[] = [];
    for (let zoom = 0; zoom <= maxZoom; zoom++) {
        const corner1 = tileCoordForCoordAndZ([extent[0], extent[1]], zoom);
        const corner2 = tileCoordForCoordAndZ([extent[2], extent[3]], zoom);
        ranges.push({
            zoom,
            xRange: sortedRange(corner1[1], corner2[1]),
            yRange: sortedRange(corner1[2], corner2[2]),
        });
    }
    return ranges;
}

/**
 * Counts the tiles in a set of ranges without visiting each tile
 *
 * @param {ZoomTileRange[]} ranges Tile ranges per zoom level
 * @returns {number} Total number of tiles
 */
export function countTiles(ranges: ZoomTileRange[]): number {
    return ranges.reduce(
        (count, { xRange, yRange }) =>
            count + (xRange[1] - xRange[0] + 1) * (yRange[1] - yRange[0] + 1),
        0,
    );
}
