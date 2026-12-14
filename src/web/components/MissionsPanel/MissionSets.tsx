import { ReactNode, useContext, useId, useState } from "react";
import Icon from "@mdi/react";
import {
    mdiTrashCanOutline,
    mdiPencilOutline,
    mdiEyeOutline,
    mdiEyeOffOutline,
    mdiChevronDown,
    mdiChevronRight,
} from "@mdi/js";
import { JaiaContext, JaiaDispatchContext } from "../../context/JaiaContext";
import { JaiaActions } from "../../context/jaia-actions";
import { historyManager } from "../../data/history/histroy-manager";
import { InactiveMissionSet } from "../../types/context-types";
import { fitMissionSetName } from "../../utils/input";
import { MissionSetStorageDialog } from "./MissionSetStorage/MissionSetStorageDialog";
import { MissionSetEditorDialog } from "./MissionSetEditor/MissionSetEditorDialog";

export default function MissionSets({ children }: { children: ReactNode }) {
    const {
        missionSet,
        inactiveMissionSets = [],
        activeSetIndex = 0,
        missionSetHidden,
    } = useContext(JaiaContext);
    const dispatch = useContext(JaiaDispatchContext);
    const [dialog, setDialog] = useState<"Load" | "Save" | "Combine" | null>(null);
    const contentId = useId();
    const [expanded, setExpanded] = useState(true);
    const [draft, setDraft] = useState<string>();
    function open(dialog: "Load" | "Combine" | "Save") {
        setDraft(undefined);
        setDialog(dialog);
    }
    const close = () => {
        if (dialog !== "Save") setExpanded(true);
        setDialog(null);
    };
    const active = missionSet.getMissions().size > 0;
    const sets: (InactiveMissionSet | undefined)[] = [...inactiveMissionSets];
    if (active) sets.splice(activeSetIndex, 0, undefined);

    function header(inactiveSet: InactiveMissionSet | undefined, name: string) {
        const count = inactiveSet?.plan.missions.length ?? missionSet.getMissions().size;
        const hidden = inactiveSet ? inactiveSet.hidden : missionSetHidden;
        const visibility = (hidden ? "Show " : "Hide ") + name + " on map";
        if (!inactiveSet && draft !== undefined)
            return (
                <form
                    className="set-row"
                    onSubmit={(event) => {
                        event.preventDefault();
                        if (draft.trim())
                            dispatch({
                                type: JaiaActions.CHANGE_MISSION_SET_NAME,
                                missionSetName: draft.trim(),
                            });
                        setDraft(undefined);
                    }}
                >
                    <input
                        autoFocus
                        className="set-name"
                        aria-label="Mission set name"
                        value={draft}
                        onChange={(event) => setDraft(fitMissionSetName(event.target.value))}
                        onKeyDown={(event) => {
                            if (event.key === "Escape") setDraft(undefined);
                        }}
                    />
                    <button disabled={!draft.trim()}>Done</button>
                    <button type="button" onClick={() => setDraft(undefined)}>
                        Cancel
                    </button>
                </form>
            );
        return (
            <div className="set-row">
                <button
                    className="select-set"
                    aria-expanded={!inactiveSet && expanded}
                    aria-controls={inactiveSet ? undefined : contentId}
                    aria-pressed={!inactiveSet}
                    aria-label={"Select " + name}
                    onClick={() => {
                        setDraft(undefined);
                        setExpanded(inactiveSet ? true : !expanded);
                        if (inactiveSet)
                            dispatch({ type: JaiaActions.ACTIVATE_MISSION_SET, inactiveSet });
                    }}
                >
                    <Icon
                        path={!inactiveSet && expanded ? mdiChevronDown : mdiChevronRight}
                        size={0.9}
                    />
                    <span>
                        {name}
                        <small>
                            {!inactiveSet && "Active · "}
                            {count} {count === 1 ? "mission" : "missions"}
                        </small>
                    </span>
                </button>
                {!inactiveSet && (
                    <>
                        <button
                            aria-label="Rename mission set"
                            title="Rename mission set"
                            onClick={() => setDraft(missionSet.getName())}
                        >
                            <Icon path={mdiPencilOutline} size={0.85} />
                        </button>
                        <button className="save-set" onClick={() => open("Save")}>
                            Save
                        </button>
                    </>
                )}
                <button
                    title={visibility}
                    aria-label={visibility}
                    aria-pressed={!hidden}
                    onClick={() =>
                        dispatch({ type: JaiaActions.TOGGLE_SET_VISIBILITY, inactiveSet })
                    }
                >
                    <Icon path={hidden ? mdiEyeOffOutline : mdiEyeOutline} size={0.95} />
                </button>
                <button
                    className="remove-set"
                    aria-label={"Remove " + name}
                    title="Remove from Missions"
                    onClick={() => {
                        if (
                            window.confirm(
                                `Remove “${name}” from Missions? Unsaved changes will be lost. Saved copies stay on the hub.`,
                            )
                        )
                            dispatch({ type: JaiaActions.REMOVE_MISSION_SET, inactiveSet });
                    }}
                >
                    <Icon path={mdiTrashCanOutline} size={0.95} />
                </button>
            </div>
        );
    }
    return (
        <>
            <div className="route-actions set-actions">
                <button onClick={() => open("Load")}>Load</button>
                <button onClick={() => open("Combine")}>Combine</button>
                <button
                    disabled={!historyManager.canUndo()}
                    onClick={() => {
                        setDraft(undefined);
                        setExpanded(true);
                        dispatch({ type: JaiaActions.CLICKED_UNDO });
                    }}
                >
                    Undo
                </button>
            </div>
            {sets.length > 0 && (
                <div className="set-list">
                    {sets.map((set, index) => {
                        const name = (set?.plan.name ?? missionSet.getName()) || "Untitled";
                        return (
                            <section
                                key={index}
                                className="set-group"
                                aria-label={name}
                                data-active={!set}
                            >
                                {header(set, name)}
                                {!set && (
                                    <div id={contentId} className="set-missions" hidden={!expanded}>
                                        {children}
                                    </div>
                                )}
                            </section>
                        );
                    })}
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
