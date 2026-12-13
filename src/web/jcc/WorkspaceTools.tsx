import { useContext } from "react";
import { JaiaContext, JaiaDispatchContext } from "../context/JaiaContext";
import { JaiaActions } from "../context/jaia-actions";
import { historyManager } from "../data/history/histroy-manager";
import { ButtonNames, ButtonTypes } from "../types/context-types";
import ActivateAllButton from "../components/__buttons__/ActivateAllButton/ActivateAllButton";
import DataOffloadAllButton from "../components/__buttons__/DataOfffloadAllButton/DataOffloadAllButton";
import RallyButton from "../components/__buttons__/RallyButton/RallyButton";

export default function WorkspaceTools() {
    const context = useContext(JaiaContext);
    const dispatch = useContext(JaiaDispatchContext);
    const bots = context.bots.getBots();

    function open(buttonName: ButtonNames, buttonType = ButtonTypes.PANEL) {
        dispatch({ type: JaiaActions.CLICKED_BUTTON, buttonName, buttonType });
    }

    return (
        <div className="workspace-tools">
            <h2>Tools</h2>
            <div>
                <ActivateAllButton bots={bots} />
                Activate all bots
            </div>
            <div>
                <DataOffloadAllButton bots={bots} />
                Offload all bots
            </div>
            <div>
                <RallyButton />
                Add rally point
            </div>
            <button
                disabled={!historyManager.canUndo()}
                onClick={() => dispatch({ type: JaiaActions.CLICKED_UNDO })}
            >
                Undo
            </button>
            <button onClick={() => open(ButtonNames.MEASURE_TOOL, ButtonTypes.MAP_MODE)}>
                Measure distance
            </button>
            <button onClick={() => open(ButtonNames.EXCLUSION_ZONES_PANEL)}>Obstacle zones</button>
            <button onClick={() => open(ButtonNames.HELP_PANEL)}>Help</button>
            <button onClick={() => open(ButtonNames.JAIA_ABOUT_PANEL)}>About JAIA</button>
        </div>
    );
}
