import React, { useEffect } from "react";

import { pamAudioPopup } from "./PamAudioMap";
import { PamAudioRecording } from "./PamAudioSelector";

export const PAM_AUDIO_POPUP_WIDTH = 300;

export interface OpenPamAudio {
    recording: PamAudioRecording;
    left: number;
    top: number;
}

interface Props extends OpenPamAudio {
    onClose: () => void;
}

/**
 * A recording's popup over the plots; a click on it closes it, as on the map
 */
export default function PamAudioPlotPopup(props: Props) {
    const ref = React.useRef<HTMLDivElement>(null);

    useEffect(() => {
        ref.current?.replaceChildren(pamAudioPopup(props.recording));
    }, [props.recording]);

    return (
        <div
            ref={ref}
            className="pamAudioPlotPopup"
            data-testid="pam-audio-plot-popup"
            style={{ left: props.left, top: props.top }}
            onClick={props.onClose}
        />
    );
}
