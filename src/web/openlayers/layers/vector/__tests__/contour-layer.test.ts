import { APIErrorCode } from "@proto/jaiabot/messages/rest_api";
import { TaskPacket } from "@proto/jaiabot/messages/jaia_dccl";
import { contourLayer } from "../contour-layer";
import { taskPackets } from "../../../../data/task_packets/task-packets";
import { taskPacketFilter } from "../../../../data/task_packets/task-packet-filter";
import { jaia_rest_api, JaiaRESTAPIError } from "../../../../utils/jaia-rest-api";
import { getNotifications } from "../../../../utils/notifications";

const bottomDive: TaskPacket = { dive: { bottom_dive: true } };
const apiError = new JaiaRESTAPIError(APIErrorCode.API_ERROR__INTERNAL_ERROR, "Contours failed");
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
        jest.spyOn(jaia_rest_api, "geojson_request").mockResolvedValue({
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
        });

        contourLayer.updateFeatures();
        await settle();

        expect(contourLayer.getVectorLayer().getSource().getFeatures()).toHaveLength(1);
    });
});
