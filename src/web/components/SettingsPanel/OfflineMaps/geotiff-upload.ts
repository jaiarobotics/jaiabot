import { jaiaAPI } from "../../../utils/jaia-api";

async function putChunk(mapName: string, chunkIndex: number, chunk: Uint8Array<ArrayBuffer>) {
    const response = await jaiaAPI.putOfflineGeoTiffChunk(mapName, chunkIndex, chunk);
    if (!response.ok) {
        const body = await response.json().catch((): null => null);
        throw new Error(body?.error?.message ?? `${response.status} ${response.statusText}`);
    }
}

/**
 * Sends a GeoTIFF to the hub in chunks, then the empty chunk that tells it to extract the tiles.
 * Throws with the hub's message if it refuses any chunk, so nothing is reported as extracting.
 */
export async function uploadGeoTIFFChunks(
    mapName: string,
    reader: ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>>,
    onProgress: (bytesUploaded: number) => void,
) {
    let bytesUploaded = 0;
    let chunkIndex = 0;
    try {
        while (true) {
            const result = await reader.read();
            if (result.done) {
                await putChunk(mapName, chunkIndex, new Uint8Array());
                return;
            }
            await putChunk(mapName, chunkIndex, result.value);
            bytesUploaded += result.value.length;
            onProgress(bytesUploaded);
            chunkIndex += 1;
        }
    } catch (e) {
        await reader.cancel().catch((): void => undefined);
        throw e;
    }
}
