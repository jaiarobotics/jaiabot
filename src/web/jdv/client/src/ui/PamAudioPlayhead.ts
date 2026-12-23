export const PLAYHEAD_UPDATE_MS = 100;

// The time, in microseconds, of the PAM audio playing from either the map or the plots
let playhead: number | null = null;
const listeners = new Set<(t: number | null) => void>();

export function getPamAudioPlayhead() {
    return playhead;
}

export function setPamAudioPlayhead(t: number | null) {
    playhead = t;
    listeners.forEach((listener) => listener(t));
}

/**
 * @param {(t: number | null) => void} listener Called each time the playhead moves or is cleared
 * @returns {() => void} Stops calling it
 */
export function onPamAudioPlayhead(listener: (t: number | null) => void) {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}
