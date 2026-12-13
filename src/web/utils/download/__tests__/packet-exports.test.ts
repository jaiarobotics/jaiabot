import JSZip from "jszip";
import { getKMZ } from "../kmz-export";
import { getCSV } from "../csv-export";

test("partial packets leave CSV columns blank without dropping the row", async () => {
    const csv = await getCSV([{ bot_id: 1, start_time: "1000000", dive: { depth_achieved: 0 } }]);
    const row = csv.split("\n")[1].split(",");
    expect(row.slice(1, 5)).toEqual(["1", "", "", ""]);
    expect(row[7]).toBe("0.000");
});

test("KMZ keeps located dives without measurements or GPS duration and skips missing locations", async () => {
    const icons = jest
        .spyOn(global, "fetch")
        .mockResolvedValue({ blob: async () => new Blob(["icon"]) } as Response);
    try {
        const archive = await getKMZ([
            { bot_id: 1, dive: { depth_achieved: 8, start_location: { lon: -71, lat: 41 } } },
            { bot_id: 2, dive: { depth_achieved: 4 } },
        ]);
        const zip = await JSZip.loadAsync(archive);
        const kml = await zip.file("doc.kml").async("string");
        expect(kml).toContain("Bot-ID: 1");
        expect(kml).not.toContain("Bot-ID: 2");
        expect(kml).not.toContain("undefined");
    } finally {
        icons.mockRestore();
    }
});
