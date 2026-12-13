import { ReactNode, useContext, useState } from "react";
import Icon from "@mdi/react";
import { mdiTrashCanOutline } from "@mdi/js";
import { JaiaContext, JaiaDispatchContext } from "../../context/JaiaContext";
import { JaiaActions } from "../../context/jaia-actions";
import { historyManager } from "../../data/history/histroy-manager";
import { InactiveMissionSet } from "../../types/context-types";
import { MissionSetStorageDialog } from "./MissionSetStorage/MissionSetStorageDialog";
import { MissionSetEditorDialog } from "./MissionSetEditor/MissionSetEditorDialog";

export default function MissionSets({ children }: { children: ReactNode }) {
    const { missionSet, inactiveMissionSets = [] } = useContext(JaiaContext);
    const dispatch = useContext(JaiaDispatchContext);
    const [dialog, setDialog] = useState<"Load" | "Save" | "Combine" | null>(null);
    const close = () => setDialog(null);
    const active = missionSet.getMissions().size > 0;

    function removeButton(inactiveSet?: InactiveMissionSet) {
        const name = (inactiveSet?.plan.name ?? missionSet.getName()) || "Untitled";
        return (
            <button
                className="remove-set"
                aria-label={"Remove " + name}
                onClick={() => {
                    if (
                        window.confirm(
                            `Remove “${name}” from Missions? Unsaved changes will be lost. Saved copies stay on the hub.`,
                        )
                    ) {
                        dispatch({ type: JaiaActions.REMOVE_MISSION_SET, inactiveSet });
                    }
                }}
            >
                <Icon path={mdiTrashCanOutline} size={1} />
            </button>
        );
    }

    return (
        <>
            <div className="route-actions set-actions">
                <button onClick={() => setDialog("Load")}>Load</button>
                <button onClick={() => setDialog("Combine")}>Combine</button>
                <button
                    disabled={!historyManager.canUndo()}
                    onClick={() => dispatch({ type: JaiaActions.CLICKED_UNDO })}
                >
                    Undo
                </button>
            </div>
            {inactiveMissionSets.length > 0 && (
                <details className="other-sets" open={!active}>
                    <summary>Other open sets ({inactiveMissionSets.length})</summary>
                    {inactiveMissionSets.map((set, i) => (
                        <div className="route-actions set-row" key={i}>
                            <button
                                onClick={() =>
                                    dispatch({
                                        type: JaiaActions.ACTIVATE_MISSION_SET,
                                        inactiveSet: set,
                                    })
                                }
                            >
                                <span>{set.plan.name || "Untitled"}</span>
                                <small>Activate</small>
                            </button>
                            {removeButton(set)}
                        </div>
                    ))}
                </details>
            )}
            {active && (
                <div className="active-set">
                    <h3>Active set</h3>
                    <div className="route-actions set-row">
                        {children}
                        <button onClick={() => setDialog("Save")}>Save</button>
                        {removeButton()}
                    </div>
                </div>
            )}
            {dialog === "Combine" ? (
                <MissionSetEditorDialog workspace onClose={close} />
            ) : (
                dialog && (
                    <MissionSetStorageDialog
                        mode={dialog}
                        missionSetName={dialog === "Save" ? missionSet.getName() : ""}
                        onClose={close}
                    />
                )
            )}
        </>
    );
}
