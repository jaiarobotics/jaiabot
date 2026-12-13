import { useState, useEffect } from "react";
import { createPortal } from "react-dom";

import { JCC_CONTAINER } from "../../../utils/constants";
import { listSavedMissionSetsFromHub } from "./mission-set-storage";
import { fitMissionSetName } from "../../../utils/input";
import SaveMissionSetButton from "./SaveMissionSetButton/SaveMissionSetButton";
import LoadMissionSetButton from "./LoadMissionSetButton/LoadMissionSetButton";
import DeleteMissionSetButton from "./DeleteMissionSetButton/DeleteMissionSetButton";
import ImportMissionSetButton from "./ImportMissionSetButton/ImportMissionSetButton";
import ExportMissionSetButton from "./ExportMissionSetButton/ExportMissionSetButton";

import "./MissionSetStorage.less";

interface DialogProps {
    mode?: "Save" | "Load";
    missionSetName: string;
    onClose: () => void;
}

export function MissionSetStorageDialog(props: DialogProps) {
    const loading = props.mode === "Load";
    const saving = props.mode === "Save";
    const [saveName, setSaveName] = useState(props.missionSetName);
    const [savedNames, setSavedNames] = useState<string[]>();
    const [error, setError] = useState(false);

    /**
     * Fetches the list of saved mission set names from the Hub and updates state.
     *
     * @returns {void}.
     */
    const refreshNames = () => {
        setError(false);
        listSavedMissionSetsFromHub()
            .then(setSavedNames)
            .catch(() => setError(true));
    };

    useEffect(() => {
        refreshNames();
    }, []);

    return createPortal(
        <div className="jaia-dialog-container">
            <div className={props.mode ? "blocking-overlay workspace-sets" : "blocking-overlay"}>
                <div className="jaia-dialog set-storage">
                    <h1>{props.mode ? props.mode + " mission set" : "Mission Set Storage"}</h1>
                    {!loading && (
                        <div className="input-container">
                            <label>Mission Set Name</label>
                            <input
                                type="text"
                                value={saveName}
                                onChange={(evt) => {
                                    setSaveName(fitMissionSetName(evt.target.value));
                                }}
                            />
                        </div>
                    )}
                    {error && <p role="alert">Could not read saved sets from the hub.</p>}
                    {savedNames && !error && (
                        <>
                            {!saving && (
                                <div className="stored-sets-container">
                                    <label>Stored Mission Sets</label>
                                    {loading && !savedNames.length && <p>No saved sets found.</p>}
                                    <ul className="stored-set-names">
                                        {savedNames.map((name) => (
                                            <li
                                                key={name}
                                                className={
                                                    name === saveName
                                                        ? "stored-set-row selected"
                                                        : "stored-set-row"
                                                }
                                                onClick={() => setSaveName(name)}
                                            >
                                                {name}
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                            )}
                            <div className="button-row">
                                {!saving && (
                                    <DeleteMissionSetButton
                                        saveName={saveName}
                                        savedNames={savedNames}
                                        clearSaveName={() => setSaveName("")}
                                        onDeleted={refreshNames}
                                    />
                                )}
                                {!loading && (
                                    <SaveMissionSetButton
                                        saveName={saveName}
                                        savedNames={savedNames}
                                        onSaved={saving ? props.onClose : refreshNames}
                                    />
                                )}
                                {!saving && (
                                    <LoadMissionSetButton
                                        saveName={saveName}
                                        savedNames={savedNames}
                                        newSet={loading}
                                        onClose={props.onClose}
                                    />
                                )}
                            </div>
                        </>
                    )}
                    <div className="line-break"></div>
                    <div className="button-row">
                        {!loading && <ExportMissionSetButton saveName={saveName} />}
                        {!saving && (
                            <ImportMissionSetButton newSet={loading} onClose={props.onClose} />
                        )}
                    </div>
                    <button onClick={props.onClose}>Close</button>
                </div>
            </div>
        </div>,
        document.getElementById(JCC_CONTAINER),
    );
}
