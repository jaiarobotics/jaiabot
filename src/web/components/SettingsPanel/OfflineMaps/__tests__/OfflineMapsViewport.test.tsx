import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";

import OfflineMaps from "../OfflineMaps";
import { offlineLayerManager } from "../../../../openlayers/layers/offline/offline-layer-manager";
import { view } from "../../../../openlayers/views/view";
import { LayerTitles } from "../../../../types/openlayers-types";

const ESTIMATED_VIEWPORT = [800, 600];
const LARGER_VIEWPORT = [1920, 1080];

async function countTilesQueuedBySave(viewportAtSave: number[]) {
    const user = userEvent.setup();
    offlineLayerManager.clear();
    view.setViewportSize(ESTIMATED_VIEWPORT);
    const { unmount } = render(<OfflineMaps />);

    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getByRole("option", { name: LayerTitles.OSM_LAYER }));
    await user.click(screen.getByRole("button", { name: "save-map-to-hub" }));
    expect(screen.getByText("Approximate download size: 1.8 GB")).toBeInTheDocument();

    view.setViewportSize(viewportAtSave);
    await user.click(screen.getByRole("button", { name: "Save" }));
    unmount();

    return offlineLayerManager.getTileDescriptors().length;
}

describe("Save Map to Hub", () => {
    beforeEach(() => {
        view.setCenter([0, 0]);
        view.setZoom(12);
        // Leaves the tiles in the queue so that they can be counted
        jest.spyOn(
            offlineLayerManager as unknown as { startDownloading: () => Promise<void> },
            "startDownloading",
        ).mockResolvedValue();
    });

    test("saves the area the estimate was made for when the viewport changes before Save", async () => {
        const estimatedTileCount = await countTilesQueuedBySave(ESTIMATED_VIEWPORT);
        const savedTileCount = await countTilesQueuedBySave(LARGER_VIEWPORT);

        expect(estimatedTileCount).toBeGreaterThan(0);
        expect(savedTileCount).toBe(estimatedTileCount);
    });
});
