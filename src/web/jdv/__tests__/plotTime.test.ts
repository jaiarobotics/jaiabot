import { clickPoint, plotTimeAt } from "../client/src/tools/plotTime";

const T0 = Date.parse("2026-12-15T18:48:00.000Z");
const T1 = Date.parse("2026-12-15T18:50:00.000Z");
const AREA = { left: 100, width: 400 };

describe("plotTimeAt", () => {
    test("finds the time across a date axis", () => {
        const range = ["2026-12-15T18:48:00.000Z", "2026-12-15T18:50:00.000Z"];
        expect(plotTimeAt(AREA, 100, range)).toBe(T0 * 1e3);
        expect(plotTimeAt(AREA, 300, range)).toBe((T0 + 60e3) * 1e3);
        expect(plotTimeAt(AREA, 500, range)).toBe(T1 * 1e3);
    });

    test("takes a range in milliseconds", () => {
        expect(plotTimeAt(AREA, 200, [T0, T1])).toBe((T0 + 30e3) * 1e3);
    });

    test("gives nothing for an unreadable range or an empty plot area", () => {
        expect(plotTimeAt(AREA, 200, ["not a date", "2026-12-15T18:50:00.000Z"])).toBeNull();
        expect(plotTimeAt({ left: 100, width: 0 }, 100, [T0, T1])).toBeNull();
    });
});

describe("clickPoint", () => {
    const click = new MouseEvent("click", { clientX: 0, clientY: 0 });
    const touch = { point: { x: 240, y: 310 }, time: 10_000 };

    test("takes a tap's position, which Plotly's click from it lacks", () => {
        expect(clickPoint(click, touch, 10_100)).toEqual({ x: 240, y: 310 });
    });

    test("takes the click's own position for a mouse, or a touch long past", () => {
        const mouse = new MouseEvent("click", { clientX: 55, clientY: 66 });
        expect(clickPoint(mouse, null, 10_100)).toEqual({ x: 55, y: 66 });
        expect(clickPoint(mouse, touch, 11_000)).toEqual({ x: 55, y: 66 });
    });
});
