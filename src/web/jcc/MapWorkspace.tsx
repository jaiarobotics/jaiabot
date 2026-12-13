import { useContext, useReducer } from "react";
import { JaiaContext, JaiaDispatchContext } from "../context/JaiaContext";
import { JaiaActions } from "../context/jaia-actions";
import { ButtonNames, ButtonTypes } from "../types/context-types";
import { LayerTitles } from "../types/openlayers-types";
import { layers } from "../openlayers/layers/layers";
import OfflineMaps from "../components/SettingsPanel/OfflineMaps/OfflineMaps";
import "./MapWorkspace.less";

const baseMaps = [
    [LayerTitles.OSM_LAYER, "Streets", "OpenStreetMap"],
    [LayerTitles.ARC_GIS_SATELLITE_LAYER, "Satellite", "ArcGIS imagery"],
    [LayerTitles.NOAA_ENC_LAYER, "NOAA charts", "Nautical charts"],
    [LayerTitles.NATURAL_EARTH_LAYER, "Natural Earth", "Offline · Hub"],
] as const;

const overlays = [
    [LayerTitles.BOT_LAYER, "Bots"],
    [LayerTitles.HUB_LAYER, "Hubs"],
    [LayerTitles.MISSION_LAYER, "Missions"],
    [LayerTitles.GHOST_MISSION_LAYER, "Ghost missions"],
    [LayerTitles.RALLY_LAYER, "Rally points"],
    [LayerTitles.HUB_COMMS_LAYER, "Hub range"],
    [LayerTitles.DIVE_LAYER, "Dive packets"],
    [LayerTitles.DRIFT_LAYER, "Drift packets"],
    [LayerTitles.CONTOUR_LAYER, "Depth contours"],
    [LayerTitles.EXCLUDED_TASK_PACKETS_LAYER, "Excluded packets"],
] as const;

const lengths = [0, 50, 100, 150, 250, 500, 1000, Infinity];

export default function MapWorkspace({
    meters,
    setMeters,
}: {
    meters: number;
    setMeters: (meters: number) => void;
}) {
    const index = lengths.indexOf(meters);
    const context = useContext(JaiaContext);
    const dispatch = useContext(JaiaDispatchContext);
    const [, refresh] = useReducer((value) => value + 1, 0);
    const count = context.exclusionZoneSet.getZones().size;
    function selectBase(title: LayerTitles) {
        for (const [key] of baseMaps) layers.getLayer(key).setVisible(key === title);
        refresh();
    }
    return (
        <section className="map-workspace">
            <h2>Base map</h2>
            <div className="base-picker" role="radiogroup" aria-label="Base map">
                {baseMaps.map(([title, name, description]) => (
                    <label key={title}>
                        <input
                            type="radio"
                            name="base-map"
                            aria-label={name}
                            checked={layers.getLayer(title).getVisible()}
                            onChange={() => selectBase(title)}
                        />
                        <span>
                            {name}
                            <small>{description}</small>
                        </span>
                    </label>
                ))}
            </div>
            {!context.jaiaGlobal.getIsConnectedToInternet() && (
                <p>No internet detected. Use Natural Earth or a saved layer.</p>
            )}
            <button
                className="zone-link"
                onClick={() =>
                    dispatch({
                        type: JaiaActions.CLICKED_BUTTON,
                        buttonType: ButtonTypes.PANEL,
                        buttonName: ButtonNames.EXCLUSION_ZONES_PANEL,
                    })
                }
            >
                Obstacle zones <span>{count} ›</span>
            </button>
            <div className="path-length">
                <label htmlFor="path-length">Bot paths</label>
                <button
                    aria-label="Shorten bot paths"
                    disabled={index === 0}
                    onClick={() => setMeters(lengths[index - 1])}
                >
                    −
                </button>
                <select
                    id="path-length"
                    value={meters}
                    onChange={(event) => setMeters(Number(event.target.value))}
                >
                    {lengths.map((length) => (
                        <option key={length} value={length}>
                            {length === 0 ? "Off" : length === Infinity ? "Full" : `${length} m`}
                        </option>
                    ))}
                </select>
                <button
                    aria-label="Lengthen bot paths"
                    disabled={index === lengths.length - 1}
                    onClick={() => setMeters(lengths[index + 1])}
                >
                    +
                </button>
            </div>
            <details>
                <summary>Map overlays</summary>
                <div className="overlay-picker">
                    {overlays.map(([title, name]) => {
                        const layer = layers.getLayer(title);
                        return (
                            <label key={title}>
                                <input
                                    type="checkbox"
                                    checked={layer.getVisible()}
                                    onChange={(e) => {
                                        layer.setVisible(e.target.checked);
                                        refresh();
                                    }}
                                />
                                {name}
                            </label>
                        );
                    })}
                </div>
            </details>
            <OfflineMaps workspace />
        </section>
    );
}
