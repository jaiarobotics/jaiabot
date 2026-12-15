import { Warning } from "@proto/jaiabot/messages/health";
import { MissionState } from "@proto/jaiabot/messages/mission";
import { getShutdownDataWarning } from "../shutdown-data-warning";

const NOT_OFFLOADED = "Mission data has not been offloaded from the Bot.";
const OFFLOAD_FAILED = "A data offload failed, so mission data is still on the Bot.";
const POST_OFFLOAD_FAILED =
    "The last data offload reached the Hub, but the Bot's cleanup afterwards failed.";

describe("getShutdownDataWarning", () => {
    test.each([
        MissionState.IN_MISSION__UNDERWAY__RECOVERY__STOPPED,
        MissionState.POST_DEPLOYMENT__RECOVERED,
        MissionState.POST_DEPLOYMENT__DATA_OFFLOAD,
        MissionState.POST_DEPLOYMENT__FAILED,
    ])("warns in %s", (missionState) => {
        expect(getShutdownDataWarning(missionState, [])).toBe(NOT_OFFLOADED);
    });

    test.each([
        MissionState.PRE_DEPLOYMENT__IDLE,
        MissionState.PRE_DEPLOYMENT__WAIT_FOR_MISSION_PLAN,
        MissionState.POST_DEPLOYMENT__IDLE,
        MissionState.POST_DEPLOYMENT__SHUTTING_DOWN,
    ])("is silent in %s", (missionState) => {
        expect(getShutdownDataWarning(missionState, [])).toBe("");
    });

    test.each([
        Warning.WARNING__MISSION__DATA_OFFLOAD_FAILED,
        Warning.WARNING__MISSION__DATA_PRE_OFFLOAD_FAILED,
    ])("reports %s in any state", (warning) => {
        expect(getShutdownDataWarning(MissionState.POST_DEPLOYMENT__IDLE, [warning])).toBe(
            OFFLOAD_FAILED,
        );
    });

    describe("when the Bot's post-offload step failed", () => {
        const postOffloadFailed = Warning.WARNING__MISSION__DATA_POST_OFFLOAD_FAILED;

        test("says the data reached the Hub", () => {
            expect(
                getShutdownDataWarning(MissionState.POST_DEPLOYMENT__IDLE, [postOffloadFailed]),
            ).toBe(POST_OFFLOAD_FAILED);
        });

        test("reports a failed offload instead", () => {
            expect(
                getShutdownDataWarning(MissionState.POST_DEPLOYMENT__FAILED, [
                    postOffloadFailed,
                    Warning.WARNING__MISSION__DATA_OFFLOAD_FAILED,
                ]),
            ).toBe(OFFLOAD_FAILED);
        });

        test("reports data that has not been offloaded since instead", () => {
            expect(
                getShutdownDataWarning(MissionState.POST_DEPLOYMENT__RECOVERED, [
                    postOffloadFailed,
                ]),
            ).toBe(NOT_OFFLOADED);
        });
    });

    test("ignores unrelated warnings", () => {
        expect(
            getShutdownDataWarning(MissionState.POST_DEPLOYMENT__IDLE, [
                Warning.WARNING__VEHICLE__NO_FORWARD_PROGRESS,
            ]),
        ).toBe("");
    });
});
