import { LogCommand, LogTaskPacket } from "../shared/LogMessages";
import { Log } from "./Log";
import { Plot } from "./Plot";
import { GeoJSONFeatureCollection } from "ol/format/GeoJSON";
import { SeriesDescriptor } from "./SeriesDescriptor";

export type ActiveGoals = {
    [key: string]: {
        _utime_: number;
        active_goal: number;
    }[];
};

export interface ConvertStatus {
    done: boolean;
    errors: { [logName: string]: string };
}

export interface LogStream {
    group: string;
    type: string;
    schemes: string[];
    entries: number;
    bytes: number;
    firstUtime: number;
    lastUtime: number;
    rate: number;
}

export interface LogStreams {
    bytes: number;
    fileBytes: number;
    entries: number;
    firstUtime: number;
    lastUtime: number;
    overheadBytes: number;
    streams: LogStream[];
}

export type ExtractFormat = "HDF5" | "CSV" | "GOBY";

export interface ExtractRequest {
    log: string;
    streams: { group: string; type: string }[];
    maxFrequency: number | null;
    format: ExtractFormat;
}

/**
 * Initiates a browser download of the given URL, with filename and mimeType
 *
 * @param {string} url URL of the target
 * @param {string} [filename='filename'] Default filename to save the URL as
 * @param {string} [mimeType='text/plain'] MIME type of the content
 * @returns {Promise<void>} A Promise for the fetch operation
 */
function downloadURL(url: string, filename: string | null = null, mimeType: string | null = null) {
    return downloadResponse(fetch(url, { method: "GET" }), filename, mimeType);
}

function getFilenameFromContentDisposition(contentDisposition: string | null): string | null {
    if (contentDisposition == null) {
        return null;
    }
    const filenameMatch = contentDisposition.match(/filename="([^"]+)"|filename=([^;]+)/);
    if (filenameMatch == null) {
        return null;
    }

    return filenameMatch[1] ?? filenameMatch[2] ?? null;
}

/**
 * Saves the body of a fetch response as a file in the browser
 *
 * @param {Promise<Response>} response The fetch response
 * @param {string} [filename] Filename to save as, by default from the Content-Disposition header
 * @param {string} [mimeType] MIME type of the content, by default from the Content-Type header
 * @returns {Promise<void>} A Promise for the download
 */
function downloadResponse(
    response: Promise<Response>,
    filename: string | null = null,
    mimeType: string | null = null,
) {
    return response
        .then(async (res) => {
            const blob = await res.blob();

            if (res.headers.get("Content-Type") == "application/json") {
                const body = JSON.parse(await blob.text());
                if (body.error != null) {
                    throw new Error(body.error);
                }
            }

            // Get mime type from response header if not provided
            mimeType = mimeType ?? res.headers.get("Content-Type") ?? "application/octet-stream";

            // Get filename from content-disposition header if not provided
            filename =
                filename ??
                getFilenameFromContentDisposition(res.headers.get("Content-Disposition")) ??
                "file.bin";
            return blob;
        })
        .then((blob) => {
            const objectURL = URL.createObjectURL(new Blob([blob], { type: mimeType }));
            const link = document.createElement("a");
            link.href = objectURL;
            link.download = filename;
            link.click();
            // revoking synchronously can cancel the download before the browser reads the URL
            setTimeout(() => URL.revokeObjectURL(objectURL), 0);
        });
}

/**
 * Response for the GET logs endpoint
 *
 * @interface GetLogsResponse
 * @typedef {GetLogsResponse}
 */
interface GetLogsResponse {
    availableSpace: number;
    logs: Log[];
}

export class LogApi {
    /**
     * Perform GET request
     *
     * @param {string} url URL of the endpoint
     * @returns {Promise<any>} A Promise of the JSON-decoded object
     */
    static async getJSON(url: string) {
        var request = new Request(url, {
            method: "GET",
            headers: new Headers({ "Content-Type": "application/json" }),
        });

        return fetch(request)
            .then((resp) => resp.json())
            .then((response_object) => {
                // If there's an error message in there, we need to throw it
                if (response_object.error != null) {
                    throw new Error(response_object.error);
                } else {
                    return response_object;
                }
            });
    }

    /**
     * Download a GET request
     *
     * @param {string} url URL to download
     * @returns {Promise<void>} Promise for the download
     */
    static downloadFile(url: string) {
        return fetch(url, { method: "GET" })
            .then((res) => res.blob())
            .then((blob) => {
                var file = window.URL.createObjectURL(blob);
                window.location.assign(file);
            });
    }

    /**
     * Do a POST request with a JSON payload
     *
     * @param {string} url URL of endpoint
     * @param {object} payload Object to send as JSON payload
     * @returns {Promise<any>} Promise for the JSON-decoded response body
     */
    static post(url: string, payload: object) {
        var request = new Request(url, {
            method: "POST",
            headers: new Headers({ "Content-Type": "application/json" }),
            body: JSON.stringify(payload),
        });

        return fetch(request)
            .then((resp) => resp.json())
            .then((response_object) => {
                // If there's an error message in there, we need to throw it
                if (response_object.error != null) {
                    throw new Error(response_object.error);
                } else {
                    return response_object;
                }
            });
    }

    /**
     * Get a series corresponding to a set of log files and paths
     *
     * @param {string[]} logs Array of log names
     * @param {string[]} paths Comma-separate list of HDF paths to return
     * @returns {Promise<Plot[]>} Promise of an array of Plot objects
     */
    static getSeries(logs: string[], paths: string[]) {
        var url = new URL("/jdv/series", window.location.origin);
        url.searchParams.append("log", logs.join(","));
        url.searchParams.append("path", paths.join(","));

        return this.getJSON(url.toString()) as Promise<Plot[]>;
    }

    // Gets all of the logs and associated metadata for each
    static get_logs(): Promise<GetLogsResponse> {
        return this.getJSON("/jdv/logs");
    }

    /**
     * Get a list of the paths present in a set of logs
     *
     * @param {string[]} logs Array of log names
     * @param {string} root_path Path of the root path to look for child paths
     * @returns {Promise<string[]>}
     */
    static getPaths(logs: string[], root_path: string = null) {
        var url = new URL("/jdv/paths", window.location.origin);
        url.searchParams.append("log", logs.join(","));

        if (root_path !== null) {
            url.searchParams.append("root_path", root_path);
        }

        return this.getJSON(url.toString()) as Promise<string[]>;
    }

    /**
     * Get a list of map path data
     *
     * @param {string[]} logs Array of log names
     * @returns {Pomise<MapData>}
     */
    static getMapData(logs: string[]) {
        var url = new URL("/jdv/map", window.location.origin);
        url.searchParams.append("log", logs.join(","));

        type MapData = {
            [key: number]: number[][];
        };

        return this.getJSON(url.toString()) as Promise<MapData>;
    }

    /**
     * Get a list of the commands in a set of logs
     *
     * @param {string[]} logs Array of log names
     * @returns {Promise<LogCommand>} Promise of an array of LogCommands
     */
    static getCommands(logs: string[]) {
        var url = new URL("/jdv/commands", window.location.origin);
        url.searchParams.append("log", logs.join(","));

        type LogCommands = {
            [key: string]: LogCommand[];
        };

        return this.getJSON(url.toString()) as Promise<LogCommands>;
    }

    /**
     * Get a list of the active goals in a set of logs
     *
     * @param {string[]} logs Array of log names
     * @returns {Promise<ActiveGoals>} Promise of an ActiveGoals object
     */
    static async getActiveGoal(logs: string[]): Promise<ActiveGoals> {
        var url = new URL("/jdv/active-goal", window.location.origin);
        url.searchParams.append("log", logs.join(","));

        return (await this.getJSON(url.toString())) as ActiveGoals;
    }

    /**
     * Get a list of task packets in a set of logs
     *
     * @param {string[]} logs Array of log names
     * @returns {Promise<LogTaskPacket[]>} An array of task packets
     */
    static async getTaskPackets(logs: string[]) {
        var url = new URL("/jdv/task-packet", window.location.origin);
        url.searchParams.append("log", logs.join(","));

        return (await this.getJSON(url.toString())) as LogTaskPacket[];
    }

    /**
     * Gets a GeoJSON object for the computed depth contours
     *
     * @param {string[]} logs Array of log names
     * @returns {Promise<GeoJSONFeatureCollection>} A GeoJSON feature collection with the computed depth contours
     */
    static async getDepthContours(logs: string[]) {
        var url = new URL("/jdv/depth-contours", window.location.origin);
        url.searchParams.append("log", logs.join(","));

        return (await this.getJSON(url.toString())) as GeoJSONFeatureCollection;
    }

    /**
     * Gets a GeoJSON object for the computed interpolated drifts
     *
     * @param {string[]} logs Array of log names
     * @returns {Promise<GeoJSONFeatureCollection>} A GeoJSON feature collection with the interpolated drifts
     */
    static async getDriftInterpolations(logs: string[]) {
        var url = new URL("/jdv/interpolated-drifts", window.location.origin);
        url.searchParams.append("log", logs.join(","));

        return (await this.getJSON(url.toString())) as GeoJSONFeatureCollection;
    }

    /**
     * Gets a list of objects corresponding to a set of log files and a path
     *
     * @param {string[]} logs Array of log names
     * @param {string} path HDF path to return
     * @returns {Promise<any[]>} Promise of an array of objects
     */
    static async getObjects<T>(logs: string[], path: string) {
        var url = new URL("/jdv/objects", window.location.origin);
        url.searchParams.append("log", logs.join(","));
        url.searchParams.append("path", path);

        return (await this.getJSON(url.toString())) as T[];
    }

    /**
     * Deletes a log
     *
     * @param {string} logName Name of the log to delete
     * @returns {Promise<Response>} Response of the DELETE request
     */
    static async deleteLog(logName: string) {
        const request = new Request(`/jdv/log/${logName}`, { method: "DELETE" });
        return fetch(request);
    }

    /**
     * Download MOOS messages as a CSV file
     *
     * @param {string[]} logs Array of log names
     * @param {number[]} time_range
     * @returns {Promise<void>} Promise of the request
     */
    static async getMOOS(logs: string[], time_range: number[]) {
        var url = new URL("/jdv/moos", window.location.origin);
        url.searchParams.append("log", logs.join(","));
        url.searchParams.append("t_start", String(time_range[0]));
        url.searchParams.append("t_end", String(time_range[1]));

        return downloadURL(url.toString(), "moos.csv", "text/csv");
    }

    static async getUBX(logs: string[]) {
        var url = new URL("/jdv/ubx", window.location.origin);
        url.searchParams.append("file", logs.join(","));

        return downloadURL(url.toString());
    }

    /**
     * Initiates a conversion from .goby to .h5 on the backend, if necessary, and responds with the conversion status
     *
     * @param {string[]} logs Array of log names
     * @returns {Promise<ConvertStatus>} The status of the conversion operation
     */
    static async postConvertIfNeeded(logs: string[]) {
        return (await this.post("/jdv/convert-if-needed", logs)) as ConvertStatus;
    }

    /**
     * Get the streams in a log, with their entry counts and sizes
     *
     * @param {string} log Log name
     * @returns {Promise<LogStreams>} The log's streams
     */
    static async getStreams(log: string) {
        var url = new URL("/jdv/streams", window.location.origin);
        url.searchParams.append("log", log);

        return (await this.getJSON(url.toString())) as LogStreams;
    }

    /**
     * Download an extract of a log holding only the selected streams
     *
     * @param {ExtractRequest} extractRequest The log, streams, maximum rate and format
     * @returns {Promise<void>} Promise for the download
     */
    static async downloadExtract(extractRequest: ExtractRequest) {
        return downloadResponse(
            fetch("/jdv/extract", {
                method: "POST",
                headers: new Headers({ "Content-Type": "application/json" }),
                body: JSON.stringify(extractRequest),
            }),
        );
    }

    static async getAllSeriesDescriptors(logs: string[]) {
        var url = new URL("/jdv/all-series-descriptors", window.location.origin);
        url.searchParams.append("log", logs.join(","));

        return (await this.getJSON(url.toString())) as SeriesDescriptor[];
    }
}
