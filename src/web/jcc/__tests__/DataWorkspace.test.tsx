import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TaskPacket } from "@proto/jaiabot/messages/jaia_dccl";
import { JaiaContext, JaiaDispatchContext } from "../../context/JaiaContext";
import { makeMutableState } from "../../context/handlers/__tests__/handler-test-utils";
import { JaiaActions } from "../../context/jaia-actions";
import { ButtonNames } from "../../types/context-types";
import { MapFeatureTypes } from "../../types/openlayers-types";
import { taskPackets } from "../../data/task_packets/task-packets";
import { taskPacketFilter } from "../../data/task_packets/task-packet-filter";
import { getCSV } from "../../utils/download/csv-export";
import { getKMZ } from "../../utils/download/kmz-export";
import { downloadFile, getCTDFiles } from "../../utils/download/download";
import { error } from "../../utils/notifications";
import DataWorkspace from "../DataWorkspace";
import { diveSamples } from "../../data/task_packets/dive-samples";

jest.mock("../../utils/download/csv-export");
jest.mock("../../utils/download/kmz-export");
jest.mock("../../utils/download/download");
jest.mock("../../utils/notifications");

const first: TaskPacket = {
    bot_id: 1,
    start_time: "1000000",
    mission_name: "Bay",
    dive: {
        depth_achieved: 0,
        measurement: [{ mean_temperature: 0, mean_salinity: 30 }, { mean_temperature: 12 }],
    },
};
const second = { ...first, bot_id: 2, dive: { depth_achieved: 7 } };

function setup(packets: TaskPacket[]) {
    const state = makeMutableState();
    state.visiblePanel = ButtonNames.TASK_PACKET_FILTER;
    taskPackets.setIncludedTaskPackets(packets);
    const dispatch = jest.fn();
    const view = () => (
        <JaiaContext.Provider value={{ ...state }}>
            <JaiaDispatchContext.Provider value={dispatch}>
                <DataWorkspace expanded={false} toggle={jest.fn()}>
                    Packet controls
                </DataWorkspace>
            </JaiaDispatchContext.Provider>
        </JaiaContext.Provider>
    );
    const { rerender } = render(view());
    return { state, dispatch, refresh: () => rerender(view()) };
}

afterEach(() => {
    taskPackets.setIncludedTaskPackets([]);
    taskPackets.setExcludedTaskPackets([]);
    taskPacketFilter.reset();
    makeMutableState().jaiaGlobal.resetSelectedTaskPacket();
    jest.clearAllMocks();
});

test("dives are ordered in time, preserve zero and average only the recorded values", () => {
    const samples = diveSamples([
        { ...second, start_time: "2000000" },
        {},
        first,
        { ...first, start_time: "invalid" },
    ]);
    expect(samples).toHaveLength(2);
    expect(samples[0]).toMatchObject({ depth: 0, temperature: 6, salinity: 30 });
    expect(samples[1]).toMatchObject({ depth: 7, temperature: undefined, salinity: undefined });
});

test("chart and map use the same bot, time and feature type, even with simultaneous dives", () => {
    const { state, dispatch, refresh } = setup([first, second]);
    const point = screen.getByRole("button", { name: /Bot 1 .*Mean salinity/ });
    fireEvent.click(point);
    const clickedTaskPacket = { botID: 1, startTime: 1000000, type: MapFeatureTypes.DIVE };
    expect(dispatch).toHaveBeenCalledWith({
        type: JaiaActions.CLICKED_TASK_PACKET,
        clickedTaskPacket,
    });
    state.visiblePanel = ButtonNames.TASK_PACKET_PANEL;
    state.jaiaGlobal.setSelectedTaskPacket(clickedTaskPacket);
    refresh();
    expect(screen.getAllByRole("button", { pressed: true })).toHaveLength(3);
    expect(screen.getByText("Packet controls")).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("button", { name: /Bot 1 .*Depth/ }), { key: "ArrowRight" });
    expect(dispatch).toHaveBeenLastCalledWith({
        type: JaiaActions.CLICKED_TASK_PACKET,
        clickedTaskPacket: { ...clickedTaskPacket, botID: 2 },
    });
    state.jaiaGlobal.setSelectedTaskPacket({ ...clickedTaskPacket, botID: 2 });
    refresh();
    expect(screen.getByRole("button", { pressed: true })).toHaveAccessibleName(/Bot 2 .*Depth/);
    taskPackets.setIncludedTaskPackets([]);
    refresh();
    expect(screen.queryByText("Packet controls")).toBeNull();
    expect(screen.getByText(/No dives/)).toBeVisible();
});

test("bot, mission and time scope both packet downloads while CTD always requests the hub", async () => {
    const { dispatch, refresh } = setup([
        first,
        second,
        { ...first, start_time: "2000000", mission_name: "Pier" },
        { ...first, start_time: "3000000" },
    ]);
    taskPackets.setExcludedTaskPackets([{ ...first, start_time: "1500000" }]);
    fireEvent.change(screen.getByLabelText("Filter by bot"), { target: { value: "1" } });
    expect(dispatch).toHaveBeenCalledWith({ type: JaiaActions.CHANGE_TASK_PACKET_BOT, botID: 1 });
    taskPacketFilter.setBotID(1);
    taskPacketFilter.setDeselectedMissionSetKeys(new Set(["Pier"]));
    taskPacketFilter.setSliderWindow(1000000, 2000000);
    taskPacketFilter.setAutoFollowUpper(false);
    refresh();
    expect(screen.getAllByRole("button", { name: /Depth achieved/ })).toHaveLength(1);
    fireEvent.click(screen.getByLabelText("Download CSV"));
    await waitFor(() => expect(downloadFile).toHaveBeenCalledTimes(1));
    expect(getCSV).toHaveBeenCalledWith([first]);
    fireEvent.click(screen.getByLabelText("Download KMZ"));
    await waitFor(() => expect(downloadFile).toHaveBeenCalledTimes(2));
    expect(getKMZ).toHaveBeenCalledWith([first]);
    taskPacketFilter.setBotID(3);
    refresh();
    expect(screen.getByLabelText("Download CSV")).toBeDisabled();
    expect(screen.getByLabelText("Download KMZ")).toBeDisabled();
    jest.mocked(getCTDFiles).mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(screen.getByLabelText("Download CTD"));
    await waitFor(() => expect(error).toHaveBeenCalledWith(expect.stringContaining("CTD")));
    expect(getCTDFiles).toHaveBeenCalledWith();
    expect(screen.getByLabelText("Download CTD")).toBeEnabled();
});
