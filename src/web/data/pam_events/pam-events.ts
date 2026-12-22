import { PamEventReport } from "@proto/jaiabot/messages/jaia_dccl";

// The hub holds at most this many too
const MAX_PAM_EVENTS = 500;

export class PamEvents {
    private events: PamEventReport[] = [];
    private last: number | undefined;

    getEvents() {
        return this.events;
    }

    /**
     * @returns {number | undefined} Number of the latest event the hub has sent us
     */
    getLast() {
        return this.last;
    }

    /**
     * Takes in a 'pam_events' response
     *
     * @param {PamEventReport[]} events Events after the last number asked for
     * @param {number} last Number of the latest event the hub received
     * @returns {PamEventReport[]} Events that arrived since the last update, to alert the operator to
     *
     * @notes
     * The first response, and the first after the hub restarts, replace what's held without
     * alerting: those events happened before this client was watching.
     */
    update(events: PamEventReport[], last: number) {
        const continuing = this.last !== undefined && last >= this.last;
        this.events = (continuing ? [...this.events, ...events] : events).slice(-MAX_PAM_EVENTS);
        this.last = last;
        return continuing ? events : [];
    }
}

export const pamEvents = new PamEvents();

/**
 * @param {PamEventReport} event Event to describe
 * @returns {string} Local time the sound started, to the second
 */
export function pamEventTime(event: PamEventReport) {
    return new Date(Number(event.start_time) / 1000).toLocaleTimeString();
}

/**
 * @param {PamEventReport} event Event to describe
 * @returns {string} One line for an alert, e.g. "Bot 1 heard a sound 31 dB above the background at 4:38:55 PM"
 */
export function pamEventAlert(event: PamEventReport) {
    return `Bot ${event.bot_id} heard a sound ${Math.round(event.peak_excess)} dB above the background at ${pamEventTime(event)}`;
}
