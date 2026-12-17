import { handleAddMission, handleDuplicateMission } from "../mission-handlers";
import { handleClickedNode } from "../selection-handlers";
import { makeMutableState, resetHandlerSingletons } from "./handler-test-utils";
import { JaiaActions } from "../../jaia-actions";
import Mission from "../../../data/mission_set/mission";
import { missionSet } from "../../../data/mission_set/mission-set";
import { jaiaGlobal } from "../../../data/jaia_global/jaia-global";
import { NodeTypes } from "../../../types/jaia-system-types";
import { JaiaContextType } from "../../../types/context-types";

function selectHub(state: JaiaContextType) {
    return handleClickedNode(state, {
        type: JaiaActions.CLICKED_NODE,
        clickedNode: { type: NodeTypes.HUB, id: 1 },
    });
}

beforeEach(() => {
    resetHandlerSingletons();
});

describe("clearing the node selection", () => {
    test("adding a mission closes the open details panel", () => {
        const state = selectHub(makeMutableState());
        expect(state.visibleDetails).toBe(NodeTypes.HUB);

        handleAddMission(state);

        expect(jaiaGlobal.getSelectedNode().type).toBe(NodeTypes.NONE);
        expect(state.visibleDetails).toBe(NodeTypes.NONE);
    });

    test("duplicating a mission closes the open details panel", () => {
        const missionID = missionSet.addMission(new Mission());
        const state = selectHub(makeMutableState());
        expect(state.visibleDetails).toBe(NodeTypes.HUB);

        handleDuplicateMission(state, { type: JaiaActions.DUPLICATE_MISSION, missionID });

        expect(jaiaGlobal.getSelectedNode().type).toBe(NodeTypes.NONE);
        expect(state.visibleDetails).toBe(NodeTypes.NONE);
    });
});
