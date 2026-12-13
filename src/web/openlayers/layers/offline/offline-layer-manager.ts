import TileLayer from "ol/layer/Tile";
import { XYZ, TileImage } from "ol/source";
import { Collection } from "ol";
import { map } from "../../maps/map";
import { view } from "../../views/view";
import { jaiaAPI } from "../../../utils/jaia-api";

const MAX_ZOOM = 19;
const CONCURRENT_TILES_COUNT = 4;

// Keep the area fixed between the size estimate and confirmation, even if the viewport changes.
export function planTiles(layer: TileLayer<TileImage>) {
    const extent = view.calculateExtent();
    const projection = view.getProjection();
    const source = layer.getSource();
    const grid = source.getTileGridForProjection(projection);
    const ranges: { z: number; minX: number; minY: number; maxX: number; maxY: number }[] = [];
    let count = 0;
    for (let z = grid.getMinZoom(); z <= Math.min(MAX_ZOOM, grid.getMaxZoom()); z++) {
        const range = grid.getTileRangeForExtentAndZ(extent, z);
        const full = grid.getFullTileRange(z);
        const minX = Math.max(range.minX, full?.minX ?? range.minX);
        const minY = Math.max(range.minY, full?.minY ?? range.minY);
        const maxX = Math.min(range.maxX, full?.maxX ?? range.maxX);
        const maxY = Math.min(range.maxY, full?.maxY ?? range.maxY);
        if (minX > maxX || minY > maxY) continue;
        count += (maxX - minX + 1) * (maxY - minY + 1);
        ranges.push({ z, minX, minY, maxX, maxY });
    }

    function* tiles() {
        for (const { z, minX, minY, maxX, maxY } of ranges) {
            for (let x = minX; x <= maxX; x++) {
                for (let y = minY; y <= maxY; y++) {
                    yield { z, x, y };
                }
            }
        }
    }
    return { title: layer.get("title") as string, count, tiles, source, projection };
}

export type TilePlan = ReturnType<typeof planTiles>;

async function saveTile(plan: TilePlan, z: number, x: number, y: number) {
    const existing = await fetch(`/maps/${plan.title}/${z}/${x}/${y}`, { method: "HEAD" });
    if (existing.ok) return;
    if (existing.status !== 404) throw new Error("Cannot check hub tiles");
    const url = plan.source.tileUrlFunction([z, x, y], window.devicePixelRatio, plan.projection);
    if (!url) throw new Error("Missing tile URL");
    const tile = await fetch(url);
    if (!tile.ok) throw new Error("Tile unavailable");
    const saved = await jaiaAPI.putOfflineTile(plan.title, z, x, y, await tile.blob());
    if (!saved.ok) throw new Error("Tile upload failed");
}

class OfflineLayerManager {
    private layers = new Collection<TileLayer<TileImage>>();
    private availableDiskBytes: number | undefined;
    private download: {
        title: string;
        total: number;
        completed: number;
        failed: number;
        canceled: boolean;
        running: boolean;
    };

    constructor() {
        this.createOfflineLayers();
    }

    getDownload() {
        return this.download;
    }

    getLayers() {
        return this.layers;
    }

    getLayer(title: string) {
        return this.layers.getArray().find((layer) => layer.get("title") === title);
    }

    getAvailableDiskBytes() {
        return this.availableDiskBytes;
    }

    clear() {
        if (this.download?.running) this.download.canceled = true;
    }

    async add(plan: TilePlan) {
        if (this.download?.running || plan.count === 0) return;
        this.download = {
            title: plan.title,
            total: plan.count,
            completed: 0,
            failed: 0,
            canceled: false,
            running: true,
        };
        const progress = this.download;
        const tiles = plan.tiles();
        async function worker() {
            while (!progress.canceled) {
                const next = tiles.next();
                if (next.done === true) return;
                const { z, x, y } = next.value;
                try {
                    await saveTile(plan, z, x, y);
                    progress.completed++;
                } catch {
                    progress.failed++;
                }
            }
        }
        try {
            await Promise.all(Array.from({ length: CONCURRENT_TILES_COUNT }, worker));
            await this.createOfflineLayers();
            this.getLayer(plan.title)?.getSource().refresh();
        } finally {
            progress.running = false;
        }
    }

    async delete(layerTitle: string) {
        const result = await jaiaAPI.deleteOfflineMap(encodeURIComponent(layerTitle));
        if (!result.ok) return false;
        const layer = this.getLayer(layerTitle);
        if (layer) {
            map.removeLayer(layer);
            this.layers.remove(layer);
        }
        await this.createOfflineLayers();
        return true;
    }

    async createOfflineLayers() {
        const res = await jaiaAPI.getOfflineMaps();
        if (!Array.isArray(res?.maps)) {
            this.availableDiskBytes = undefined;
            return;
        }
        this.availableDiskBytes = res.available_disk_bytes;
        for (const tileSet of res.maps) {
            const saved = this.getLayer(tileSet.name);
            if (saved) {
                saved.set("size", tileSet.size);
                continue;
            }
            const layer = new TileLayer({
                properties: { title: tileSet.name, size: tileSet.size },
                visible: false,
                source: new XYZ({ url: `/maps/${encodeURIComponent(tileSet.name)}/{z}/{x}/{y}` }),
            });
            this.layers.push(layer);
            map.addLayer(layer);
        }
    }
}

export const offlineLayerManager = new OfflineLayerManager();
