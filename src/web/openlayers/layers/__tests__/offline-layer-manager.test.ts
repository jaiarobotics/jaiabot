import { OSMLayer } from "../tile/osm-layer";
import { view } from "../../views/view";
import { offlineLayerManager, planTiles } from "../offline/offline-layer-manager";
import { jaiaAPI } from "../../../utils/jaia-api";

const originalFetch = global.fetch;
beforeEach(() => {
    jest.spyOn(jaiaAPI, "getOfflineMaps").mockResolvedValue({
        maps: [],
        available_disk_bytes: 1000,
        total_disk_bytes: 5000,
    });
});

afterEach(() => {
    jest.restoreAllMocks();
    global.fetch = originalFetch;
});

test("the estimate and download use the same extent and only valid tiles", () => {
    const bounds = jest.spyOn(view, "calculateExtent").mockReturnValue([-500, -500, 500, 500]);
    const plan = planTiles(OSMLayer);
    bounds.mockReturnValue([-30000000, -30000000, 30000000, 30000000]);
    const tiles = [...plan.tiles()];
    expect(tiles.length).toBe(plan.count);
    expect(tiles.filter((t) => t.z === 0)).toEqual([{ z: 0, x: 0, y: 0 }]);
    expect(planTiles(OSMLayer).count).toBeGreaterThan(1000000);
    expect(bounds).toHaveBeenCalledTimes(2);
});

test("download skips cached tiles and reports both retrieval and write failures", async () => {
    jest.spyOn(view, "calculateExtent").mockReturnValue([1, 1, 2, 2]);
    const plan = planTiles(OSMLayer);
    const fetchMock = jest.fn().mockResolvedValue({ ok: true });
    global.fetch = fetchMock;
    fetchMock
        .mockResolvedValueOnce({ ok: false, status: 404 })
        .mockResolvedValueOnce({ ok: false, status: 404 })
        .mockResolvedValueOnce({ ok: false, status: 503 })
        .mockResolvedValueOnce({ ok: true })
        .mockResolvedValueOnce({ ok: true, blob: async () => new Blob() })
        .mockResolvedValueOnce({ ok: false, status: 500 });
    const upload = jest
        .spyOn(jaiaAPI, "putOfflineTile")
        .mockResolvedValue({ ok: false } as Response);
    await offlineLayerManager.add(plan);
    expect(upload).toHaveBeenCalledTimes(1);
    expect(offlineLayerManager.getDownload()).toMatchObject({
        completed: plan.count - 3,
        failed: 3,
        running: false,
    });
});

test("cancel stops scheduling tiles after in-flight requests finish", async () => {
    jest.spyOn(view, "calculateExtent").mockReturnValue([-500, -500, 500, 500]);
    const plan = planTiles(OSMLayer);
    global.fetch = jest.fn().mockResolvedValue({ ok: true });
    const job = offlineLayerManager.add(plan);
    offlineLayerManager.clear();
    await job;
    expect(global.fetch).toHaveBeenCalledTimes(4);
    expect(offlineLayerManager.getDownload()).toMatchObject({
        completed: 4,
        canceled: true,
        running: false,
    });
});
