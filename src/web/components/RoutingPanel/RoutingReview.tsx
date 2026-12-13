import { useContext, useEffect, useState } from "react";
import cloneDeep from "lodash/cloneDeep";
import isEqual from "lodash/isEqual";
import Feature from "ol/Feature";
import MultiLineString from "ol/geom/MultiLineString";
import VectorLayer from "ol/layer/Vector";
import VectorSource from "ol/source/Vector";
import { fromLonLat } from "ol/proj";
import { Stroke, Style } from "ol/style";

import { JaiaContext, JaiaDispatchContext } from "../../context/JaiaContext";
import { JaiaActions } from "../../context/jaia-actions";
import Mission from "../../data/mission_set/mission";
import { map } from "../../openlayers/maps/map";
import { RoutingAction } from "../../types/routing-types";
import { distanceLabel } from "../../utils/mission-legs";
import { buildZoneGeometry } from "../../utils/routing/router";
import { getRoutingStatus } from "../../utils/routing/routing-status";
import { describeOutcome, describeRoutingStatus } from "./routing-text";
import { previewRoute } from "./route-preview";
import { describeRouteWarning } from "../__buttons__/route-warnings";
import { UNASSIGNED_ID } from "../../utils/constants";

type Result = ReturnType<typeof previewRoute>;

function useProposedRoutes(results: Result[]) {
    useEffect(() => {
        if (!results) return;
        const lines = results.flatMap((result) =>
            result.legs.map((leg) => leg.map(({ lat, lon }) => fromLonLat([lon, lat]))),
        );
        if (!lines.length) return;
        const layer = new VectorLayer({
            source: new VectorSource({ features: [new Feature(new MultiLineString(lines))] }),
            zIndex: 6,
            style: ["#063447", "#46f4ff"].map(
                (color, i) =>
                    new Style({
                        stroke: new Stroke({
                            color,
                            width: i ? 3 : 6,
                            lineDash: [9, 8],
                            lineCap: "butt",
                        }),
                    }),
            ),
        });
        map.addLayer(layer);
        return () => {
            map.removeLayer(layer);
        };
    }, [results]);
}

export default function RoutingReview({
    mission,
    onClose,
}: {
    mission?: Mission;
    onClose: () => void;
}) {
    const context = useContext(JaiaContext);
    const dispatch = useContext(JaiaDispatchContext);
    const missions = (mission ? [mission] : [...context.missionSet.getMissions().values()]).filter(
        (m) => m.getOriginalWaypoints().length,
    );
    const geometry = buildZoneGeometry(context.exclusionZoneSet.getZones());
    const [action, setAction] = useState<RoutingAction>();
    const [results, setResults] = useState<Result[]>();
    const [changed, setChanged] = useState(false);
    const [applied, setApplied] = useState(false);
    function inputs() {
        return {
            zones: context.exclusionZoneSet.getZones(),
            routes: missions.map((m) => ({
                id: m.getMissionID(),
                originals: m.getOriginalWaypoints(),
                visible: m.getWaypoints(),
                repeats: m.getRepeats(),
            })),
        };
    }
    const [reviewed, setReviewed] = useState<ReturnType<typeof inputs>>();
    useProposedRoutes(results);
    const pending = !!action && !results;
    const applicable = results?.filter((r) => r.applicable) ?? [];

    useEffect(() => {
        if (!action) return;
        const timer = window.setTimeout(() => {
            const reviewed = cloneDeep(inputs());
            const snapshot = buildZoneGeometry(reviewed.zones);
            setReviewed(reviewed);
            setResults(
                missions
                    .filter((m) => action === "reroute" || m.isRerouted())
                    .map((m) => previewRoute(m, action, snapshot)),
            );
        }, 0);
        return () => window.clearTimeout(timer);
    }, [action]);

    function cancel() {
        setResults(undefined);
        setAction(undefined);
        setReviewed(undefined);
    }

    function apply() {
        if (!isEqual(reviewed, inputs())) {
            setChanged(true);
            cancel();
            return;
        }
        dispatch({
            type:
                action === "reroute"
                    ? JaiaActions.REROUTE_MISSIONS
                    : JaiaActions.RESTORE_ORIGINAL_WAYPOINTS,
            missionIDs: applicable.map((result) => result.missionID),
        });
        setApplied(true);
        cancel();
    }

    function start(next: RoutingAction) {
        setChanged(false);
        setApplied(false);
        setAction(next);
    }

    return (
        <section className="routing-review">
            <h2>
                {action
                    ? action === "reroute"
                        ? "Reroute preview"
                        : "Restore preview"
                    : mission
                      ? `Mission ${mission.getMissionID()} routing`
                      : "Mission routing"}
            </h2>
            <p>Changes affect the draft only. Running bots keep their sent plans.</p>
            {changed && <p role="alert">Routes or zones changed. Preview again before applying.</p>}
            {pending && <p role="status">Calculating routes…</p>}
            {results && (
                <>
                    {results.some((r) => r.legs.length > 0) && (
                        <p className="route-key">Proposed legs · dashed cyan</p>
                    )}
                    {results.map((result) => {
                        const delta = Math.round(result.after - result.before);
                        const id = result.missionID;
                        return (
                            <article key={id}>
                                <strong>Mission {id}</strong>
                                {!result.applicable ? (
                                    <p role="alert">{describeOutcome(result.outcome)}</p>
                                ) : (
                                    <>
                                        <p>
                                            Legs · {distanceLabel(result.before)} →{" "}
                                            {distanceLabel(result.after)} ({delta > 0 ? "+" : ""}
                                            {delta} m)
                                        </p>
                                        <p>
                                            {result.outcome.kind === "changed"
                                                ? `Detour points · ${result.outcome.detoursAdded}`
                                                : "Original waypoints"}
                                        </p>
                                        {result.skipped.length ? (
                                            <p role="alert">
                                                Skipped original stops · {result.skipped.join(", ")}
                                            </p>
                                        ) : (
                                            <p>No stops skipped</p>
                                        )}
                                        {result.warnings.map((warning) => (
                                            <p role="alert" key={warning}>
                                                {describeRouteWarning(
                                                    warning,
                                                    context.missionsManager.getBotID(id),
                                                    id,
                                                )}
                                            </p>
                                        ))}
                                    </>
                                )}
                            </article>
                        );
                    })}
                    <div className="route-actions preview-actions">
                        <button onClick={cancel}>Cancel</button>
                        <button disabled={!applicable.length} onClick={apply}>
                            Apply {action}
                            {results.length > 1
                                ? ` (${applicable.length} of ${results.length})`
                                : ""}
                        </button>
                    </div>
                </>
            )}
            {!action && (
                <>
                    {applied && context.rerouteReport && (
                        <p role="status">Draft updated. Undo is available in Missions.</p>
                    )}
                    {missions.map((m) => {
                        const id = m.getMissionID();
                        const botID = context.missionsManager.getBotID(id);
                        const status = getRoutingStatus(m, geometry);
                        return (
                            <article key={id}>
                                <strong>
                                    Mission {id} ·{" "}
                                    {botID === UNASSIGNED_ID ? "Unassigned" : `Bot ${botID}`}
                                </strong>
                                {describeRoutingStatus(status).map((line) => (
                                    <p key={line} className={status.isConflicted ? "conflict" : ""}>
                                        {line}
                                    </p>
                                ))}
                            </article>
                        );
                    })}
                    <div className="route-actions">
                        <button disabled={!missions.length} onClick={() => start("reroute")}>
                            Preview reroute
                        </button>
                        <button
                            disabled={!missions.some((m) => m.isRerouted())}
                            onClick={() => start("restore")}
                        >
                            Preview restore
                        </button>
                    </div>
                    <button className="routing-close" onClick={onClose}>
                        Back to missions
                    </button>
                </>
            )}
        </section>
    );
}
