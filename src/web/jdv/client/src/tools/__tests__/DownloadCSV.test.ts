import { downloadCSV } from "../DownloadCSV";
import { Plot } from "../../model/Plot";

function plot(title: string): Plot {
    return {
        title,
        y_axis_title: title,
        _utime_: [0, 1e6, 2e6, 3e6],
        series_y: [1, -2, 3, 4],
        path: `/jaiabot::example/${title}`,
    };
}

function downloadedCSV(plots: Plot[]) {
    downloadCSV(plots, [0, 3e6]);
    const blob = jest.mocked(URL.createObjectURL).mock.calls[0][0] as Blob;
    return new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.readAsText(blob);
    });
}

describe("downloadCSV", () => {
    beforeEach(() => {
        jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    });

    test("writes plot titles and values", async () => {
        const lines = (await downloadedCSV([plot("Depth"), plot("Temperature")])).split("\n");

        expect(lines[0]).toBe("Time,_utime_,Depth,Temperature");
        expect(lines[1]).toBe("1970-01-01T00:00:01.000Z,1000000,1,1");
        expect(lines[2]).toBe("1970-01-01T00:00:02.000Z,2000000,-2,-2");
    });

    test("writes plot titles a spreadsheet would run as formulas as text", async () => {
        const titles = [
            '=HYPERLINK("http://example.com","x")',
            "+1",
            "-1+1",
            "@SUM(1)",
            "\tA",
            "\rA",
            "a,=1+1",
        ];
        const header = (await downloadedCSV(titles.map(plot))).split("\n")[0];

        expect(header).toBe(
            'Time,_utime_,"\'=HYPERLINK(""http://example.com"",""x"")",\'+1,\'-1+1,\'@SUM(1),\'\tA,"\'\rA","a,=1+1"',
        );
    });

    test("leaves plot titles that are plain negative numbers alone", async () => {
        const header = (await downloadedCSV([plot("-1"), plot("-2.5")])).split("\n")[0];

        expect(header).toBe("Time,_utime_,-1,-2.5");
    });
});
