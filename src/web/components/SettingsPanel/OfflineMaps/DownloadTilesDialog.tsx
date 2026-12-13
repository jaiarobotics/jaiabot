import { Dialog, DialogContent, DialogTitle, DialogActions as Actions } from "@mui/material";
import { DialogActions } from "../../../types/context-types";

interface DialogProps {
    workspace?: boolean;
    insufficientSpace: boolean;
    estimatedSize: string;
    layer: string;
    tileCount: number;
    onClose: (dialogAction: DialogActions) => void;
}

/**
 * Produces the dialog box that appears when clicking on the Save Map to Hub arrow.
 */
export function DownloadTilesDialog(props: DialogProps) {
    const details = (
        <>
            <p>
                {props.layer} · {props.tileCount.toLocaleString()} tiles
            </p>
            <p>Estimated download · {props.estimatedSize}</p>
            {props.insufficientSpace && (
                <p role="alert">The estimate exceeds free hub storage. Zoom in or free up space.</p>
            )}
        </>
    );
    if (props.workspace) {
        const cancel = () => props.onClose(DialogActions.NONE);
        return (
            <Dialog open fullWidth maxWidth="xs" className="mission-command" onClose={cancel}>
                <DialogTitle>Save area to hub?</DialogTitle>
                <DialogContent>{details}</DialogContent>
                <Actions>
                    <button onClick={cancel}>Cancel</button>
                    <button
                        className="start"
                        disabled={props.insufficientSpace}
                        onClick={() => props.onClose(DialogActions.CONFIRMED)}
                    >
                        Save
                    </button>
                </Actions>
            </Dialog>
        );
    }

    return (
        <div className="jaia-dialog-container">
            <div className="blocking-overlay" onClick={() => {}}>
                <div className="jaia-dialog">
                    <h1>Save area to hub?</h1>
                    {details}
                    <div className="dialog-button-row">
                        <button
                            className="dialog-button"
                            onClick={() => props.onClose(DialogActions.NONE)}
                        >
                            Cancel
                        </button>
                        <button
                            className="dialog-button"
                            disabled={props.insufficientSpace}
                            onClick={() => props.onClose(DialogActions.CONFIRMED)}
                        >
                            Save
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}
