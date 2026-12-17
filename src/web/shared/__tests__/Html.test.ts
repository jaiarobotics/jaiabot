import { escapeHtml, formatNumber, safeHtml, SafeHtml } from "../Html";

describe("escapeHtml", () => {
    test("escapes markup characters", () => {
        expect(escapeHtml(`<a href="x" title='y'>&</a>`)).toBe(
            "&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;",
        );
    });

    test("converts other values to strings", () => {
        expect(escapeHtml(3)).toBe("3");
        expect(escapeHtml(null)).toBe("null");
    });
});

describe("safeHtml", () => {
    test("escapes interpolated values", () => {
        const value = '<img src="x" onerror="alert(1)">';
        const result = safeHtml`<td>${value}</td>`;

        expect(result).toBeInstanceOf(SafeHtml);
        expect(result.html).toBe(
            "<td>&lt;img src=&quot;x&quot; onerror=&quot;alert(1)&quot;&gt;</td>",
        );
    });

    test("nests SafeHtml without escaping it again", () => {
        const row = safeHtml`<tr><td>${"a & b"}</td></tr>`;

        expect(safeHtml`<table>${row}</table>`.html).toBe(
            "<table><tr><td>a &amp; b</td></tr></table>",
        );
        expect(safeHtml``.html).toBe("");
    });
});

describe("formatNumber", () => {
    test("formats numbers", () => {
        expect(formatNumber(12.345, 2)).toBe("12.35");
        expect(formatNumber(-1.25, 1)).toBe("-1.3");
        expect(formatNumber(0.4)).toBe("0.4");
        expect(formatNumber(0, 1)).toBe("0.0");
    });

    test("shows missing or non-numeric values as unknown", () => {
        expect(formatNumber(undefined, 2)).toBe("?");
        expect(formatNumber(null)).toBe("?");
        expect(formatNumber("<b>1</b>", 2)).toBe("?");
        expect(formatNumber(Infinity, 2)).toBe("?");
    });

    test("does not show blank or boolean values as zero", () => {
        for (const value of ["", "  ", "\n", false, true, [], [5], {}]) {
            expect(formatNumber(value, 1)).toBe("?");
        }
        expect(formatNumber("0", 1)).toBe("0.0");
        expect(formatNumber(" 2.5 ", 1)).toBe("2.5");
    });
});
