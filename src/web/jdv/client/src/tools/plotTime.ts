import { ISODateToMicros } from "./date";

/**
 * The time at a horizontal position on a plot with a time x axis
 *
 * @param {{ left: number; width: number }} plotArea The plot area's position on screen
 * @param {number} clientX The position on screen
 * @param {(string | number)[]} xRange The x axis range, as Plotly gives it
 * @returns {number | null} Time in microseconds, or null if it can't be worked out
 */
export function plotTimeAt(
    plotArea: { left: number; width: number },
    clientX: number,
    xRange: (string | number)[],
): number | null {
    const [t0, t1] = xRange.map((x) =>
        typeof x === "number" ? x * 1e3 : ISODateToMicros(String(x)),
    );
    if (t0 == null || t1 == null || !(plotArea.width > 0)) {
        return null;
    }
    return t0 + ((clientX - plotArea.left) / plotArea.width) * (t1 - t0);
}

export interface ScreenPoint {
    x: number;
    y: number;
}

// Longest gap from a touch ending to the click Plotly makes from it
const TAP_CLICK_MS = 500;

/**
 * Where a click on a plot happened. Plotly makes a click from a tap, but without the tap's
 * position, so a tap that just ended gives it.
 *
 * @param {MouseEvent} event The click
 * @param {{ point: ScreenPoint; time: number } | null} lastTouchEnd Where and when (ms) the last touch ended
 * @param {number} now The time now, in milliseconds
 * @returns {ScreenPoint} The position on screen
 */
export function clickPoint(
    event: MouseEvent,
    lastTouchEnd: { point: ScreenPoint; time: number } | null,
    now: number,
): ScreenPoint {
    if (lastTouchEnd && now - lastTouchEnd.time < TAP_CLICK_MS) {
        return lastTouchEnd.point;
    }
    return { x: event.clientX, y: event.clientY };
}
