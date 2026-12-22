import { PamEvents, pamEventAlert } from "../pam-events";
import { PamEventReport } from "@proto/jaiabot/messages/jaia_dccl";

function makeEvent(botId: number, startSeconds: number): PamEventReport {
    return {
        bot_id: botId,
        start_time: String(startSeconds * 1_000_000),
        duration: 1,
        peak_excess: 30.6,
        peak_level: -20,
    } as unknown as PamEventReport;
}

describe("PamEvents", () => {
    test("holds the first response without alerting", () => {
        const store = new PamEvents();

        const alerts = store.update([makeEvent(1, 10), makeEvent(2, 20)], 2);

        expect(alerts).toEqual([]);
        expect(store.getEvents()).toHaveLength(2);
        expect(store.getLast()).toBe(2);
    });

    test("alerts to events that arrive later and keeps the earlier ones", () => {
        const store = new PamEvents();
        store.update([makeEvent(1, 10)], 1);

        const later = makeEvent(1, 70);
        const alerts = store.update([later], 2);

        expect(alerts).toEqual([later]);
        expect(store.getEvents()).toEqual([makeEvent(1, 10), later]);
    });

    test("replaces what it holds without alerting when the hub restarts", () => {
        const store = new PamEvents();
        store.update([makeEvent(1, 10), makeEvent(1, 20), makeEvent(1, 30)], 3);

        const alerts = store.update([makeEvent(2, 40)], 1);

        expect(alerts).toEqual([]);
        expect(store.getEvents()).toEqual([makeEvent(2, 40)]);
        expect(store.getLast()).toBe(1);
    });

    test("keeps only the newest 500 events", () => {
        const store = new PamEvents();
        store.update([], 0);

        store.update(
            Array.from({ length: 501 }, (_, i) => makeEvent(1, i)),
            501,
        );

        expect(store.getEvents()).toHaveLength(500);
        expect(store.getEvents()[0]).toEqual(makeEvent(1, 1));
    });
});

describe("pamEventAlert", () => {
    test("names the bot and the rounded level", () => {
        expect(pamEventAlert(makeEvent(3, 0))).toMatch(
            /^Bot 3 heard a sound 31 dB above the background at /,
        );
    });
});
