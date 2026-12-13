import { useReducer, useState } from "react";
import Icon from "@mdi/react";
import { mdiArrowRight, mdiDelete } from "@mdi/js";
import {
    CircularProgress,
    FormControl,
    InputLabel,
    MenuItem,
    Select,
    SelectChangeEvent,
} from "@mui/material";
import TileLayer from "ol/layer/Tile";
import { TileImage } from "ol/source";
import { layers } from "../../../openlayers/layers/layers";
import {
    offlineLayerManager,
    planTiles,
    TilePlan,
} from "../../../openlayers/layers/offline/offline-layer-manager";
import { LayerTitles } from "../../../types/openlayers-types";
import { DialogActions } from "../../../types/context-types";
import { jaiaAPI } from "../../../utils/jaia-api";
import { bytesString } from "../../../utils/conversions";
import { openFileDialog } from "../../../utils/file";
import { DownloadTilesDialog } from "./DownloadTilesDialog";
import "./OfflineMaps.less";

interface UploadProps {
    isUploading: boolean;
    bytesUploaded: number;
    totalBytes: number;
}

const ONLINE_TILE_LAYERS: LayerTitles[] = [
    LayerTitles.OSM_LAYER,
    LayerTitles.ARC_GIS_SATELLITE_LAYER,
    LayerTitles.NOAA_ENC_LAYER,
];

// We estimate about 11 kB per tile, which is approximately correct for larger tile file sizes (such as satellite imagery).
// Other layers may be significantly less, such as Open Street Maps or NOAA ENC tiles.
const ESTIMATED_TILE_SIZE = 11_000;
const EXTRACTION_DELAY = 30_000; // ms

/**
 *  Renders the section for managing offline maps in the JCC
 */
export default function OfflineMaps({ workspace = false }) {
    const [selectedOnlineLayerTitle, setSelectedOnlineLayerTitle] = useState(LayerTitles.NONE);
    const [isUploadingGeoTIFF, setIsUploadingGeoTIFF] = useState(false);
    const [geoTIFFBytesUploaded, setGeoTIFFBytesUploaded] = useState(0);
    const [geoTIFFTotalBytes, setGeoTIFFTotalBytes] = useState(0);
    const [plan, setPlan] = useState<TilePlan>();
    const [error, setError] = useState("");
    const [, refresh] = useReducer((value) => value + 1, 0);
    const available = offlineLayerManager.getAvailableDiskBytes();
    const download = offlineLayerManager.getDownload();
    const saved = offlineLayerManager.getLayers().getArray();
    const canSave = selectedOnlineLayerTitle !== LayerTitles.NONE && !download?.running;

    /**
     * Loops through the base maps (ONLINE_TILE_LAYERS) to
     * create the options for selecting which layer to download
     *
     * @returns {MenuItem[]} Array of layers to select for download
     */
    const getOnlineTileLayerMenuItems = () => {
        return ONLINE_TILE_LAYERS.map((layerTitle) => (
            <MenuItem value={layerTitle} key={layerTitle}>
                {layerTitle}
            </MenuItem>
        ));
    };

    /**
     * Triggers the confirmation dialog before proceeding with layer download
     *
     * @returns {void}
     */
    const handleDownloadTileLayerClick = () => {
        if (!canSave) return;
        const layer = layers.getLayer(selectedOnlineLayerTitle) as TileLayer<TileImage>;
        const area = planTiles(layer);
        if (!area.count) {
            setError("Move the map to an area with tile coverage.");
            return;
        }
        setError("");
        setPlan(area);
    };

    const confirmation = plan && (
        <DownloadTilesDialog
            workspace={workspace}
            insufficientSpace={
                available !== undefined && plan.count * ESTIMATED_TILE_SIZE > available
            }
            estimatedSize={bytesString(plan.count * ESTIMATED_TILE_SIZE)}
            layer={layerName(plan.title)}
            tileCount={plan.count}
            onClose={(action) => {
                if (action === DialogActions.CONFIRMED)
                    offlineLayerManager
                        .add(plan)
                        .catch(() => setError("Could not refresh the hub map list."))
                        .finally(refresh);
                setPlan(undefined);
            }}
        />
    );

    async function remove(title: string) {
        if (!window.confirm(`Delete ${layerName(title)} from the hub for all operators?`)) return;
        setError("");
        try {
            if (!(await offlineLayerManager.delete(title))) setError("Could not delete the layer.");
        } catch {
            setError("Could not delete the layer.");
        }
        refresh();
    }

    /**
     * Opens the file explorer for geoTIFF selection
     *
     * @returns {void}
     */
    const clickedUploadGeoTiFF = async () => {
        openFileDialog(".tif", false).then((fileList) => {
            if (fileList.length) {
                uploadGeoTIFF(fileList.item(0));
            }
        });
    };

    /**
     * Uploads the geoTIFF to the Hub's map tile server
     *
     * @param {File} geoTIFF File opened by operator
     * @returns {void}
     */
    const uploadGeoTIFF = async (geoTIFF: File) => {
        if (isUploadingGeoTIFF) return;
        if (offlineLayerManager.getLayer(geoTIFF.name)) {
            setError("A layer with this name is already on the hub.");
            return;
        }
        setError("");
        setGeoTIFFBytesUploaded(0);
        setIsUploadingGeoTIFF(true);
        setGeoTIFFTotalBytes(geoTIFF.size);
        let bytesUploaded = 0;
        let chunkIndex = 0;
        try {
            const reader = geoTIFF.stream().getReader();
            while (true) {
                const result = await reader.read();
                const response = await jaiaAPI.putOfflineGeoTiffChunk(
                    encodeURIComponent(geoTIFF.name),
                    chunkIndex++,
                    result.done ? new Uint8Array() : result.value,
                );
                if (!response.ok) throw new Error("Upload failed");
                if (result.done) break;
                bytesUploaded += result.value.length;
                setGeoTIFFBytesUploaded(bytesUploaded);
            }
            setTimeout(async () => {
                await offlineLayerManager.createOfflineLayers();
                setIsUploadingGeoTIFF(false);
            }, EXTRACTION_DELAY);
        } catch {
            setError("GeoTIFF upload failed. Check the hub connection and available storage.");
            setIsUploadingGeoTIFF(false);
        }
    };

    const upload = (
        <GeoTIFFUploadStatus
            isUploading={isUploadingGeoTIFF}
            bytesUploaded={geoTIFFBytesUploaded}
            totalBytes={geoTIFFTotalBytes}
        />
    );
    if (workspace)
        return (
            <>
                <div className="storage">
                    <h2>Offline maps</h2>
                    <small>
                        {available === undefined
                            ? "Storage unavailable"
                            : bytesString(available) + " free on hub"}
                    </small>
                </div>
                {!saved.length && available !== undefined && <p>No saved layers on this hub.</p>}
                {saved.map((layer) => {
                    const title = layer.get("title");
                    return (
                        <div className="saved-layer" key={title}>
                            <label>
                                <input
                                    type="checkbox"
                                    checked={layer.getVisible()}
                                    onChange={(e) => {
                                        layer.setVisible(e.target.checked);
                                        refresh();
                                    }}
                                />
                                <span>
                                    {layerName(title)}
                                    <small>{bytesString(layer.get("size"))}</small>
                                </span>
                            </label>
                            <button
                                aria-label={`Delete ${layerName(title)}`}
                                onClick={() => remove(title)}
                                disabled={download?.running && download.title === title}
                            >
                                <Icon path={mdiDelete} size={0.9} />
                            </button>
                        </div>
                    );
                })}
                <details>
                    <summary>Save visible area to hub</summary>
                    <p>Pan and zoom to frame the area. Choose a source to estimate the download.</p>
                    <select
                        aria-label="Tile source"
                        value={selectedOnlineLayerTitle}
                        onChange={(e) => {
                            setSelectedOnlineLayerTitle(e.target.value as LayerTitles);
                            setError("");
                        }}
                    >
                        <option value={LayerTitles.NONE}>Choose map tiles</option>
                        {ONLINE_TILE_LAYERS.map((key) => (
                            <option key={key} value={key}>
                                {layerName(layers.getLayer(key).get("title"))}
                            </option>
                        ))}
                    </select>
                    <button
                        className="save-area"
                        disabled={!canSave}
                        onClick={handleDownloadTileLayerClick}
                    >
                        Review download
                    </button>
                </details>
                <TileDownloadStatus />
                <button onClick={clickedUploadGeoTiFF} disabled={isUploadingGeoTIFF}>
                    Import GeoTIFF to hub
                </button>
                {upload}
                {error && <p role="alert">{error}</p>}
                {confirmation}
            </>
        );

    return (
        <div className="offline-maps-container">
            <div className="geotiff-container">
                <div className="geotiff-select-container">
                    <div className="heading">Upload GeoTIFF to Hub</div>
                    <div onClick={() => clickedUploadGeoTiFF()}>
                        <Icon path={mdiArrowRight} />
                    </div>
                </div>
                {upload}
            </div>
            <div className="save-tiles-container">
                <div className="heading">Save Map to Hub</div>
                <div className="layer-selection-container">
                    <div className="select-section">
                        <FormControl style={{ width: "200px" }}>
                            <InputLabel>Layer</InputLabel>
                            <Select
                                value={selectedOnlineLayerTitle}
                                onChange={(evt: SelectChangeEvent) =>
                                    setSelectedOnlineLayerTitle(evt.target.value as LayerTitles)
                                }
                                label="Layer"
                            >
                                {getOnlineTileLayerMenuItems()}
                            </Select>
                        </FormControl>
                        <div onClick={() => handleDownloadTileLayerClick()}>
                            <Icon path={mdiArrowRight} />
                        </div>
                    </div>
                    <TileDownloadStatus />
                </div>
            </div>
            <div className="offline-layers-container">
                <div className="heading-container">
                    <div className="heading">Offline Layers</div>
                    <div className="disk-space">
                        Available: {available === undefined ? "Unknown" : bytesString(available)}
                    </div>
                </div>
                <OfflineLayerList />
            </div>
            {error && <p role="alert">{error}</p>}
            {confirmation}
        </div>
    );
}

/**
 * Creates the section to display the progress of the layer download
 */
function TileDownloadStatus() {
    const status = offlineLayerManager.getDownload();
    if (!status) return null;
    const { title, completed, failed, total, canceled, running } = status;
    return (
        <div className="progress-section">
            <p>
                {layerName(title)} · {completed} of {total} tiles saved{canceled && " · Canceled"}
            </p>
            {failed > 0 && <p role="alert">{failed} tiles failed. Coverage is incomplete.</p>}
            {running && !canceled && (
                <button onClick={() => offlineLayerManager.clear()}>Cancel download</button>
            )}
        </div>
    );
}

function layerName(title: string) {
    const key = ONLINE_TILE_LAYERS.find((key) => layers.getLayer(key).get("title") === title);
    if (key === LayerTitles.OSM_LAYER) return "OpenStreetMap";
    if (key === LayerTitles.ARC_GIS_SATELLITE_LAYER) return "ArcGIS satellite";
    if (key === LayerTitles.NOAA_ENC_LAYER) return "NOAA charts";
    return title;
}

/**
 * Creates the section to display the progress of the geoTIFF upload
 */
function GeoTIFFUploadStatus(props: UploadProps) {
    if (props.isUploading) {
        const uploadPercent = (props.bytesUploaded / props.totalBytes) * 100;
        const text =
            uploadPercent === 100 ? "Extracting..." : `Uploading: ${uploadPercent.toFixed(0)}%`;
        return (
            <div className="geotiff-progress-container">
                <CircularProgress
                    variant="determinate"
                    value={uploadPercent}
                    size={36}
                    style={{ verticalAlign: "middle", marginLeft: "12px", marginRight: "12px" }}
                />
                <div>{text}</div>
            </div>
        );
    }

    return;
}

/**
 * Creates the section to display the layers stored on the Hub
 */
function OfflineLayerList() {
    return (
        <ul>
            {offlineLayerManager
                .getLayers()
                .getArray()
                .map((layer) => {
                    const title = layer.get("title");
                    return (
                        <li key={title}>
                            <div className="title">{title}</div>
                            <div className="size">{bytesString(layer.get("size"))}</div>
                            <div onClick={() => offlineLayerManager.delete(title)}>
                                <Icon path={mdiDelete} />
                            </div>
                        </li>
                    );
                })}
        </ul>
    );
}
