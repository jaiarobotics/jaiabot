import { APIErrorCode } from "@proto/jaiabot/messages/rest_api";
import { jaia_rest_api, JaiaRESTAPIError } from "../jaia-rest-api";

const request = { target: { all: true }, depth_contours: { packets: [] as never[] } };

function answerWith(body: unknown) {
    jest.mocked(global.fetch).mockResolvedValueOnce({
        json: () => Promise.resolve(body),
    } as Response);
}

describe("geojson_request", () => {
    beforeEach(() => jest.spyOn(console, "error").mockImplementation(() => {}));

    test("returns the feature collection the API sends", async () => {
        const featureCollection = { type: "FeatureCollection", features: [] as never[] };
        answerWith(featureCollection);
        await expect(jaia_rest_api.geojson_request(request)).resolves.toEqual(featureCollection);
    });

    test("rejects with the API's error when the body carries one", async () => {
        answerWith({
            error: {
                code: APIErrorCode.API_ERROR__INVALID_TARGET,
                details: "No such target",
            },
        });
        const response = jaia_rest_api.geojson_request(request);
        await expect(response).rejects.toBeInstanceOf(JaiaRESTAPIError);
        await expect(response).rejects.toThrow("API_ERROR__INVALID_TARGET: No such target");
    });

    test("rejects a body that is not a feature collection", async () => {
        answerWith({});
        await expect(jaia_rest_api.geojson_request(request)).rejects.toThrow(
            "The API did not return a GeoJSON FeatureCollection",
        );
    });
});
