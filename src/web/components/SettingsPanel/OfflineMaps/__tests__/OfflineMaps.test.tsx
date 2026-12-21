import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";

import OfflineMaps from "../OfflineMaps";
import { layers } from "../../../../openlayers/layers/layers";
import { offlineLayerManager } from "../../../../openlayers/layers/offline/offline-layer-manager";
import { ZoomTileRange } from "../../../../openlayers/layers/offline/offline-tile-ranges";
import { LayerTitles } from "../../../../types/openlayers-types";

jest.mock("../../../../openlayers/layers/layers", () => ({
    layers: { getLayer: jest.fn() },
}));

jest.mock("../../../../openlayers/layers/offline/offline-layer-manager", () => ({
    offlineLayerManager: {
        add: jest.fn(),
        getTileRanges: jest.fn(),
        getTileDescriptors: (): unknown[] => [],
        getIsRunning: () => false,
        getCompletedTiles: () => 0,
        getLayers: () => ({ getArray: (): unknown[] => [] }),
        getAvailableDiskBytes: () => 0,
    },
}));

const onlineLayer = { title: LayerTitles.OSM_LAYER };
const rangesOfTileCount = (tileCount: number): ZoomTileRange[] => [
    { zoom: 0, xRange: [0, tileCount - 1], yRange: [0, 0] },
];

async function selectLayer(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getByRole("option", { name: LayerTitles.OSM_LAYER }));
}

describe("Save Map to Hub", () => {
    beforeEach(() => {
        (layers.getLayer as jest.Mock).mockImplementation((title: LayerTitles) =>
            title === LayerTitles.OSM_LAYER ? onlineLayer : undefined,
        );
    });

    test("does nothing while no layer is selected", async () => {
        const user = userEvent.setup();
        render(<OfflineMaps />);

        const arrow = screen.getByRole("button", { name: "save-map-to-hub" });
        expect(arrow).toHaveAttribute("aria-disabled", "true");
        await user.click(arrow);

        expect(offlineLayerManager.getTileRanges).not.toHaveBeenCalled();
        expect(screen.queryByText("Confirm")).not.toBeInTheDocument();
    });

    test("shows the estimated size and saves the selected layer on confirm", async () => {
        const tileRanges = rangesOfTileCount(1000);
        (offlineLayerManager.getTileRanges as jest.Mock).mockReturnValue(tileRanges);
        const user = userEvent.setup();
        render(<OfflineMaps />);

        await selectLayer(user);
        const arrow = screen.getByRole("button", { name: "save-map-to-hub" });
        expect(arrow).toHaveAttribute("aria-disabled", "false");
        await user.click(arrow);

        expect(screen.getByText("Approximate download size: 11 MB")).toBeInTheDocument();
        await user.click(screen.getByRole("button", { name: "Save" }));
        expect(offlineLayerManager.add).toHaveBeenCalledWith(onlineLayer, tileRanges);
    });

    test("blocks a download estimated at more than 2 GB", async () => {
        (offlineLayerManager.getTileRanges as jest.Mock).mockReturnValue(
            rangesOfTileCount(1_000_000),
        );
        const user = userEvent.setup();
        render(<OfflineMaps />);

        await selectLayer(user);
        await user.click(screen.getByRole("button", { name: "save-map-to-hub" }));

        expect(screen.getByText("Approximate download size: more than 2 GB")).toBeInTheDocument();
        expect(screen.getByText("Zoom in to save a smaller area.")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
        expect(offlineLayerManager.add).not.toHaveBeenCalled();
    });
});
