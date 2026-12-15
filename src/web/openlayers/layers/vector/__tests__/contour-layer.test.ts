import { FeatureCollection, Geometry } from "geojson";
import { APIErrorCode } from "@proto/jaiabot/messages/rest_api";
import { TaskPacket } from "@proto/jaiabot/messages/jaia_dccl";
import { contourLayer } from "../contour-layer";
import { taskPackets } from "../../../../data/task_packets/task-packets";
import { taskPacketFilter } from "../../../../data/task_packets/task-packet-filter";
import { jaia_rest_api, JaiaRESTAPIError } from "../../../../utils/jaia-rest-api";
import { getNotifications } from "../../../../utils/notifications";

const bottomDive: TaskPacket = { dive: { bottom_dive: true } };
const apiError = new JaiaRESTAPIError(APIErrorCode.API_ERROR__INTERNAL_ERROR, "Contours failed");
const contours: FeatureCollection<Geometry> = {
    type: "FeatureCollection",
    features: [
        {
            type: "Feature",
            properties: { stroke: "#ff0000" },
            geometry: {
                type: "LineString",
                coordinates: [
                    [-71.3, 41.6],
                    [-71.2, 41.7],
                ],
            },
        },
    ],
};
const contourWarnings = () =>
    getNotifications().filter((notification) =>
        notification.message.startsWith("Depth contours could not be generated"),
    );
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("contour layer", () => {
    beforeEach(() => {
        jest.spyOn(console, "error").mockImplementation(() => {});
        jest.spyOn(taskPackets, "getIncludedTaskPackets").mockReturnValue([
            bottomDive,
            bottomDive,
            bottomDive,
        ]);
        jest.spyOn(taskPacketFilter, "filter").mockImplementation((packets) => packets);
    });

    test("reports an API error once while it persists, and keeps the layer empty", async () => {
        jest.spyOn(jaia_rest_api, "geojson_request").mockRejectedValue(apiError);

        contourLayer.updateFeatures();
        await settle();
        contourLayer.updateFeatures();
        await settle();

        expect(contourWarnings().map((notification) => notification.message)).toEqual([
            "Depth contours could not be generated (API_ERROR__INTERNAL_ERROR: Contours failed)",
        ]);
        expect(contourLayer.getVectorLayer().getSource().getFeatures()).toHaveLength(0);
    });

    test("draws the contours the API returns", async () => {
        jest.spyOn(jaia_rest_api, "geojson_request").mockResolvedValue(contours);

        contourLayer.updateFeatures();
        await settle();

        expect(contourLayer.getVectorLayer().getSource().getFeatures()).toHaveLength(1);
    });

    test("ignores a failure from a request that a newer one has replaced", async () => {
        let rejectFirstRequest: (error: Error) => void;
        jest.spyOn(jaia_rest_api, "geojson_request")
            .mockReturnValueOnce(
                new Promise((_, reject) => {
                    rejectFirstRequest = reject;
                }),
            )
            .mockResolvedValueOnce(contours);

        contourLayer.updateFeatures();
        contourLayer.updateFeatures();
        await settle();
        rejectFirstRequest(
            new JaiaRESTAPIError(APIErrorCode.API_ERROR__INTERNAL_ERROR, "Replaced request failed"),
        );
        await settle();

        expect(contourWarnings().map((notification) => notification.message)).not.toContain(
            "Depth contours could not be generated (API_ERROR__INTERNAL_ERROR: Replaced request failed)",
        );
        expect(contourLayer.getVectorLayer().getSource().getFeatures()).toHaveLength(1);
    });
});
