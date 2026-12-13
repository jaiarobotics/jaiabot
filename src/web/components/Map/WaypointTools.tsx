import { Ref, useContext, useEffect, useImperativeHandle, useState } from "react";
import Icon from "@mdi/react";
import { mdiArrowLeft, mdiArrowRight, mdiCog, mdiDelete } from "@mdi/js";
import { fromLonLat, toLonLat } from "ol/proj";
import { Coordinate } from "ol/coordinate";
import { unByKey } from "ol/Observable";
import { GeographicCoordinate } from "@proto/jaiabot/messages/geographic_coordinate";
import { JaiaContext, JaiaDispatchContext } from "../../context/JaiaContext";
import { JaiaActions } from "../../context/jaia-actions";
import Mission from "../../data/mission_set/mission";
import { map } from "../../openlayers/maps/map";
import { missionLayer } from "../../openlayers/layers/vector/mission-layer";
import { ButtonNames, WaypointSections } from "../../types/context-types";
import { NodeTypes } from "../../types/jaia-system-types";
import { MapModes } from "../../types/openlayers-types";
import { UNASSIGNED_ID } from "../../utils/constants";
import { distanceLabel, legDistance, legStart } from "../../utils/mission-legs";
import { usePlacementCheck } from "../PlacementDialog/PlacementDialog";
import { waypointDrag } from "./waypoint-drag";

export interface MapEditing {
    placeInsertion: (coordinate: Coordinate) => boolean;
    canAppend: boolean;
}

function screenPoint({ lon, lat }: GeographicCoordinate) {
    return map.getPixelFromCoordinate(fromLonLat([lon, lat]));
}

export default function WaypointTools({ ref }: { ref: Ref<MapEditing> }) {
    const context = useContext(JaiaContext);
    const dispatch = useContext(JaiaDispatchContext);
    const { checkAndPlace, placementDialog } = usePlacementCheck();
    const selected = context?.jaiaGlobal.getSelectedWaypoint();
    const [dismissed, setDismissed] = useState<typeof selected>();
    const [insertion, setInsertion] = useState<{
        anchor: typeof selected;
        side: "before" | "after";
    }>();
    const [preview, setPreview] = useState<Mission>();
    const [, setFrame] = useState(0);
    const routeOpen = context?.visiblePanel === ButtonNames.MISSIONS_PANEL;
    const editorOpen = context?.visiblePanel === ButtonNames.WAYPOINT_PANEL;
    const editID = context?.missionSet.getMissionIDInEditMode();
    const mission = context?.missionSet.getMission(editorOpen ? selected.missionID : editID);
    const active =
        mission &&
        (routeOpen || editorOpen) &&
        context.visibleDetails === NodeTypes.NONE &&
        context.jaiaGlobal.getMapMode() === MapModes.DEFAULT &&
        context.jaiaGlobal.getZoneInEditMode() === UNASSIGNED_ID;
    const editing = active && editID === mission.getMissionID();
    const insertSide = editing && insertion?.anchor === selected ? insertion?.side : undefined;
    useEffect(() => {
        missionLayer.setCompactMarkers(true);
        return () => missionLayer.setCompactMarkers(false);
    }, []);

    useImperativeHandle(ref, () => ({
        canAppend: editing && routeOpen,
        placeInsertion(coordinate) {
            if (!insertSide) return false;
            const [lon, lat] = toLonLat(coordinate);
            const location = { lat, lon };
            checkAndPlace(
                location,
                "waypoint",
                () => {
                    setInsertion(undefined);
                    dispatch({ type: JaiaActions.ADD_WAYPOINT, location, insertSide });
                },
                { appendingTo: mission, onCancel: () => setInsertion(undefined) },
            );
            return true;
        },
    }));
    useEffect(() => {
        if (!active) return;
        let transform = "";
        const key = map.on("postrender", (event) => {
            const next = event.frameState?.coordinateToPixelTransform.join(",");
            if (next !== transform) {
                transform = next;
                setFrame((value) => value + 1);
            }
        });
        return () => unByKey(key);
    }, [active]);
    useEffect(() => {
        if (!editing || insertSide) return;
        return waypointDrag(
            mission,
            (route) => {
                missionLayer.setDragPreview(route);
                setPreview(route);
                if (route) setDismissed(selected);
                setFrame((value) => value + 1);
            },
            (waypointNum, location) => {
                checkAndPlace(location, "waypoint", () =>
                    dispatch({
                        type: JaiaActions.MOVE_WAYPOINT,
                        location,
                        clickedWaypoint: { missionID: editID, waypointNum, isMoveable: false },
                    }),
                );
            },
        );
    }, [editing, mission, editID, insertSide, selected, dispatch]);

    if (!active || !map.getSize()) return null;
    const points = (preview ?? mission).getWaypoints();
    const anchor = editorOpen && points[selected.waypointNum - 1];
    const pin = anchor && screenPoint(anchor.getLocation());
    const [width, height] = map.getSize();
    const labels: number[][] = [];
    const menu =
        pin &&
        !preview &&
        !insertSide &&
        dismissed !== selected &&
        pin[0] >= 0 &&
        pin[0] <= width &&
        pin[1] >= 0 &&
        pin[1] <= height;
    function insert(side: "before" | "after") {
        setInsertion({ anchor: selected, side });
    }
    function settings() {
        setDismissed(selected);
        if (context.visibleWaypointSection !== WaypointSections.TASK)
            dispatch({
                type: JaiaActions.CLICKED_WAYPOINT_SECTION,
                waypointSection: WaypointSections.TASK,
            });
    }
    return (
        <div className="waypoint-tools">
            {placementDialog}
            {points.slice(1).map((point, i) => {
                const start = legStart(points[i]);
                const end = point.getLocation();
                const a = screenPoint(start);
                const b = screenPoint(end);
                if (!a || !b || Math.hypot(a[0] - b[0], a[1] - b[1]) < 112) return null;
                const left = (a[0] + b[0]) / 2;
                const top = (a[1] + b[1]) / 2 - 17;
                if (
                    left < 36 ||
                    left > width - 36 ||
                    top < 12 ||
                    top > height - 24 ||
                    labels.some(([x, y]) => Math.abs(left - x) < 72 && Math.abs(top - y) < 26)
                )
                    return null;
                labels.push([left, top]);
                return (
                    <span key={i} className="leg-label" style={{ left, top }}>
                        {distanceLabel(legDistance(start, end))}
                    </span>
                );
            })}
            {insertSide && (
                <div className="insert-prompt">
                    Tap map to add {insertSide} waypoint {selected.waypointNum}
                    <button onClick={() => setInsertion(undefined)}>Cancel</button>
                </div>
            )}
            {menu && (
                <div
                    className="waypoint-menu"
                    role="group"
                    aria-label={`Waypoint ${selected.waypointNum} actions`}
                    style={{
                        left: Math.max(0, Math.min(width - 270, pin[0] - 135)),
                        top:
                            pin[1] >= 174
                                ? pin[1] - 174
                                : Math.max(0, Math.min(height - 138, pin[1] + 10)),
                    }}
                >
                    <button disabled={!editing} onClick={() => insert("before")}>
                        <Icon path={mdiArrowLeft} size={0.9} />
                        Add before
                    </button>
                    <button disabled={!editing} onClick={() => insert("after")}>
                        <Icon path={mdiArrowRight} size={0.9} />
                        Add after
                    </button>
                    <button aria-label="Waypoint settings" onClick={settings}>
                        <Icon path={mdiCog} size={0.9} />
                        Settings
                    </button>
                    <button
                        disabled={!editing}
                        onClick={() =>
                            dispatch({ type: JaiaActions.DELETE_WAYPOINT, returnToMissions: true })
                        }
                    >
                        <Icon path={mdiDelete} size={0.9} />
                        Delete
                    </button>
                    <button
                        aria-label="Close waypoint actions"
                        onClick={() => setDismissed(selected)}
                    >
                        ×
                    </button>
                </div>
            )}
        </div>
    );
}
