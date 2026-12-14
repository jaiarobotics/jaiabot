import { createXYZ } from "ol/tilegrid";
import { countTiles, sortedRange, zoomTileRanges } from "../offline-tile-ranges";

const tileGrid = createXYZ();
const tileCoordForCoordAndZ = (coordinate: number[], zoom: number) =>
    tileGrid.getTileCoordForCoordAndZ(coordinate, zoom);

const continent = [-10_000_000, 2_000_000, -5_000_000, 6_000_000];

describe("sortedRange", () => {
    test("orders tile indices numerically, not as text", () => {
        expect(sortedRange(10, 9)).toEqual([9, 10]);
        expect(sortedRange(9, 10)).toEqual([9, 10]);
        expect(sortedRange(100, 20)).toEqual([20, 100]);
    });
});

describe("zoomTileRanges", () => {
    test("returns one range per zoom level", () => {
        const ranges = zoomTileRanges([0, 0, 1, 1], 19, tileCoordForCoordAndZ);
        expect(ranges.map((range) => range.zoom)).toEqual([...Array(20).keys()]);
    });

    test("keeps both columns of an extent that spans tiles 9 and 10", () => {
        const ranges = zoomTileRanges(
            [3_000_000, 100_000, 6_000_000, 200_000],
            4,
            tileCoordForCoordAndZ,
        );
        expect(ranges[4].xRange).toEqual([9, 10]);
        expect(countTiles([ranges[4]])).toBe(2);
    });
});

describe("countTiles", () => {
    test("multiplies columns by rows and sums over zoom levels", () => {
        expect(
            countTiles([
                { zoom: 0, xRange: [0, 0], yRange: [0, 0] },
                { zoom: 5, xRange: [9, 10], yRange: [3, 5] },
            ]),
        ).toBe(7);
    });

    test("matches a tile-by-tile count", () => {
        const ranges = zoomTileRanges(continent, 8, tileCoordForCoordAndZ);
        let visited = 0;
        for (const { xRange, yRange } of ranges) {
            for (let x = xRange[0]; x <= xRange[1]; x++) {
                for (let y = yRange[0]; y <= yRange[1]; y++) {
                    visited += 1;
                }
            }
        }
        expect(countTiles(ranges)).toBe(visited);
    });

    test("counts a continent down to zoom 19 without visiting each tile", () => {
        const ranges = zoomTileRanges(continent, 19, tileCoordForCoordAndZ);
        expect(countTiles(ranges)).toBeGreaterThan(1e9);
    });
});
