import { useContext, useState } from "react";
import Icon from "@mdi/react";
import { mdiChevronRight, mdiMapMarkerPath, mdiGrid } from "@mdi/js";
import { JaiaContext, JaiaDispatchContext } from "../context/JaiaContext";
import { JaiaActions } from "../context/jaia-actions";
import { ButtonNames, ButtonTypes } from "../types/context-types";
import RouteNotice from "../components/RoutingPanel/RouteNotice";
import "./Planner.less";

export default function Planner() {
    const context = useContext(JaiaContext);
    const dispatch = useContext(JaiaDispatchContext);
    const hasSet = context.missionSet.getMissions().size > 0;
    const [newSet, setNewSet] = useState(false);
    function manual() {
        dispatch({
            type: JaiaActions.CLICKED_BUTTON,
            buttonName: ButtonNames.MISSIONS_PANEL,
            buttonType: ButtonTypes.PANEL,
        });
        dispatch({ type: JaiaActions.ADD_MISSION, newSet: !hasSet || newSet });
    }
    function survey() {
        dispatch({
            type: JaiaActions.CLICKED_BUTTON,
            buttonName: ButtonNames.SURVEY_TOOL,
            buttonType: ButtonTypes.MAP_MODE,
        });
    }
    return (
        <section className="planner-choices">
            <h2>New mission</h2>
            <RouteNotice />
            {hasSet && (
                <label className="mission-destination">
                    Add manual mission to
                    <select
                        value={newSet ? "new" : "active"}
                        onChange={(event) => setNewSet(event.target.value === "new")}
                    >
                        <option value="active">
                            {context.missionSet.getName() || "Active set"}
                        </option>
                        <option value="new">New mission set</option>
                    </select>
                </label>
            )}
            <button onClick={manual}>
                <Icon path={mdiMapMarkerPath} size={1.3} />
                <span>
                    Manual mission<small>Place waypoints and choose a task for each stop.</small>
                </span>
                <Icon path={mdiChevronRight} size={1} />
            </button>
            <button onClick={survey}>
                <Icon path={mdiGrid} size={1.3} />
                <span>
                    Survey mission
                    <small>Draw a grid and split the lanes between bots in a new set.</small>
                </span>
                <Icon path={mdiChevronRight} size={1} />
            </button>
            <button
                className="manage-zones"
                onClick={() =>
                    dispatch({
                        type: JaiaActions.CLICKED_BUTTON,
                        buttonType: ButtonTypes.PANEL,
                        buttonName: ButtonNames.EXCLUSION_ZONES_PANEL,
                    })
                }
            >
                Manage obstacle zones
            </button>
        </section>
    );
}
