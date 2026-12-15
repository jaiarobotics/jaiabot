const HTML_ENTITIES: { [char: string]: string } = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
};

export function escapeHtml(value: unknown) {
    return String(value).replace(/[&<>"']/g, (char) => HTML_ENTITIES[char]);
}

export class SafeHtml {
    constructor(readonly html: string) {}
}

/** Template tag that escapes every interpolated value, except nested SafeHtml */
export function safeHtml(strings: TemplateStringsArray, ...values: unknown[]) {
    let result = strings[0];
    values.forEach((value, index) => {
        result += (value instanceof SafeHtml ? value.html : escapeHtml(value)) + strings[index + 1];
    });
    return new SafeHtml(result);
}

export function formatNumber(value: unknown, digits?: number) {
    // Number() makes "", whitespace, false and [] zero, which would pass for a real reading
    const numeric = typeof value === "number" || (typeof value === "string" && value.trim() !== "");
    const number = Number(value);
    if (!numeric || !Number.isFinite(number)) {
        return "?";
    }
    return digits == null ? String(number) : number.toFixed(digits);
}
