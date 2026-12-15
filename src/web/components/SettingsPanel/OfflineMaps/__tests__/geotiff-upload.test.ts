import { jaiaAPI } from "../../../../utils/jaia-api";
import { uploadGeoTIFFChunks } from "../geotiff-upload";

jest.mock("../../../../utils/jaia-api", () => ({
    jaiaAPI: { putOfflineGeoTiffChunk: jest.fn() },
}));

const putChunk = jaiaAPI.putOfflineGeoTiffChunk as jest.Mock;

function readerOf(chunks: number[][]) {
    let i = 0;
    return {
        read: jest.fn(async () =>
            i < chunks.length
                ? { done: false, value: new Uint8Array(chunks[i++]) }
                : { done: true },
        ),
        cancel: jest.fn(async (): Promise<void> => undefined),
    } as unknown as ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>> & { cancel: jest.Mock };
}

function ok() {
    return { ok: true, status: 200, statusText: "OK" };
}

function refused(message: string) {
    return {
        ok: false,
        status: 400,
        statusText: "BAD REQUEST",
        json: async () => ({ error: { message } }),
    };
}

beforeEach(() => putChunk.mockReset());

test("sends each chunk then the empty chunk that starts extraction", async () => {
    putChunk.mockResolvedValue(ok());
    const progress: number[] = [];
    await uploadGeoTIFFChunks("map", readerOf([[1, 2], [3]]), (n) => progress.push(n));

    expect(putChunk.mock.calls.map(([name, index, chunk]) => [name, index, chunk.length])).toEqual([
        ["map", 0, 2],
        ["map", 1, 1],
        ["map", 2, 0],
    ]);
    expect(progress).toEqual([2, 3]);
});

test("a refused chunk stops the upload with the hub's message and never starts extraction", async () => {
    putChunk.mockResolvedValueOnce(ok()).mockResolvedValueOnce(refused("Invalid map name: '..'"));
    const reader = readerOf([[1], [2], [3]]);

    await expect(uploadGeoTIFFChunks("..", reader, () => undefined)).rejects.toThrow(
        "Invalid map name: '..'",
    );
    expect(putChunk).toHaveBeenCalledTimes(2);
    expect(putChunk.mock.calls.some(([, , chunk]) => chunk.length === 0)).toBe(false);
    expect(reader.cancel).toHaveBeenCalled();
});

test("a refused completion is reported", async () => {
    putChunk.mockResolvedValueOnce(ok()).mockResolvedValueOnce(refused("disk full"));
    await expect(uploadGeoTIFFChunks("map", readerOf([[1]]), () => undefined)).rejects.toThrow(
        "disk full",
    );
});

test("a reply without a JSON body is reported by its status", async () => {
    putChunk.mockResolvedValue({
        ok: false,
        status: 502,
        statusText: "Bad Gateway",
        json: async (): Promise<unknown> => {
            throw new SyntaxError("not JSON");
        },
    });
    await expect(uploadGeoTIFFChunks("map", readerOf([[1]]), () => undefined)).rejects.toThrow(
        "502 Bad Gateway",
    );
});
