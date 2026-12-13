import { offlineLayerManager } from "../../openlayers/layers/offline/offline-layer-manager";
import { LayerTitles } from "../../types/openlayers-types";
import { fireEvent, render, screen } from "@testing-library/react";
import { JaiaContext, JaiaDispatchContext } from "../../context/JaiaContext";
import { JaiaActions } from "../../context/jaia-actions";
import {
    makeMutableState,
    resetHandlerSingletons,
} from "../../context/handlers/__tests__/handler-test-utils";
import { GridPlanningStates } from "../../data/survey_planner/grid-plan";
import { ButtonNames, ButtonTypes, WaypointSections } from "../../types/context-types";
import { NodeTypes, CoordinateTypes } from "../../types/jaia-system-types";
import Mission from "../../data/mission_set/mission";
import { missionSet } from "../../data/mission_set/mission-set";
import { jaiaGlobal } from "../../data/jaia_global/jaia-global";
import SurveyPlanner from "../../components/SurveyPlanner/SurveyPlanner";
import WaypointPanel from "../../components/WaypointPanel/WaypointPanel";
import Workspace from "../Workspace";

beforeEach(resetHandlerSingletons);

function setup(visiblePanel: ButtonNames) {
    const state = makeMutableState();
    state.visiblePanel = visiblePanel;
    state.visibleWaypointSection = WaypointSections.LOCATION;
    const dispatch = jest.fn();
    const view = () => (
        <JaiaContext.Provider value={{ ...state }}>
            <JaiaDispatchContext.Provider value={dispatch}>
                <Workspace
                    map={<div data-testid="map" />}
                    details={null}
                    panel={
                        state.visiblePanel === ButtonNames.WAYPOINT_PANEL ? (
                            <WaypointPanel />
                        ) : state.visiblePanel === ButtonNames.SURVEY_TOOL ? (
                            <SurveyPlanner gridPlanDetails={state.gridPlan.getGridPlanDetails()} />
                        ) : null
                    }
                />
            </JaiaDispatchContext.Provider>
        </JaiaContext.Provider>
    );
    const { rerender } = render(view());
    return { state, dispatch, refresh: () => rerender(view()) };
}

const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

test("minimizing and restoring Planner preserves the survey and mounted editor", () => {
    const { state, dispatch, refresh } = setup(ButtonNames.SURVEY_TOOL);
    state.gridPlan.setMissionStart({ lat: 41, lon: -71 });
    state.gridPlan.setState(GridPlanningStates.ACCEPTING_MISSION_END_LOCATION);
    refresh();
    const draft = screen.getByText("Tap map for end location");
    click("Planner");
    refresh();
    expect(draft).not.toBeVisible();
    expect(screen.queryAllByRole("button", { expanded: true })).toHaveLength(0);
    expect(screen.getByLabelText("Stop fleet")).toBeVisible();
    click("Planner");
    expect(screen.getByText("Tap map for end location")).toBe(draft);
    expect(draft).toBeVisible();

    expect(state.gridPlan.getMissionStart()).toEqual({ lat: 41, lon: -71 });
    expect(state.gridPlan.getState()).toBe(GridPlanningStates.ACCEPTING_MISSION_END_LOCATION);
    expect(dispatch).not.toHaveBeenCalled();
});

test("full map keeps the map and waypoint selection and returns to the previous layout", () => {
    const mission = new Mission();
    mission.addWaypoint({ lat: 41, lon: -71 });
    const missionID = missionSet.addMission(mission);
    const waypoint = { missionID, waypointNum: 1, isMoveable: false };
    jaiaGlobal.setSelectedWaypoint(waypoint);
    const { state, dispatch, refresh } = setup(ButtonNames.WAYPOINT_PANEL);
    const latitude = document.querySelector(`input[name="${CoordinateTypes.LAT}"]`);
    expect(latitude).toBeVisible();
    const map = screen.getByTestId("map");
    click("Minimize");
    click("Full map");
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(screen.getByTestId("map")).toBe(map);
    click("Show controls");
    expect(screen.getByRole("button", { name: "Missions", expanded: false })).toBeVisible();
    click("Missions");
    refresh();
    expect(latitude).toBeVisible();
    expect(state.jaiaGlobal.getSelectedWaypoint()).toEqual(waypoint);
    expect(dispatch).not.toHaveBeenCalled();
});

test("switching workspaces from minimized navigates once and opens the panel", () => {
    const { state, dispatch, refresh } = setup(ButtonNames.NONE);
    click("Fleet");
    click("Planner");
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith({
        type: JaiaActions.CLICKED_BUTTON,
        buttonName: ButtonNames.PLANNER,
        buttonType: ButtonTypes.PANEL,
    });
    state.visiblePanel = ButtonNames.PLANNER;
    refresh();
    expect(screen.getByRole("button", { name: "Planner", expanded: true })).toBeVisible();
});

test("a map selection replaces bot details and opens the new editor", () => {
    const { state, dispatch, refresh } = setup(ButtonNames.NONE);
    state.visibleDetails = NodeTypes.BOT;
    refresh();
    click("Minimize");
    state.visiblePanel = ButtonNames.TASK_PACKET_PANEL;
    refresh();
    expect(dispatch).toHaveBeenCalledWith({ type: JaiaActions.CLOSED_DETAILS });
    state.visibleDetails = NodeTypes.NONE;
    refresh();
    expect(screen.getByRole("button", { name: "Data", expanded: true })).toBeVisible();
});

test("canceling a workspace change keeps an unfinished survey", () => {
    const { state, dispatch } = setup(ButtonNames.SURVEY_TOOL);
    state.gridPlan.setState(GridPlanningStates.ACCEPTING_MISSION_END_LOCATION);
    const confirm = jest.spyOn(window, "confirm").mockReturnValue(false);
    click("Offload");
    expect(confirm).toHaveBeenCalledTimes(1);
    confirm.mockRestore();
    expect(dispatch).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Planner", expanded: true })).toBeVisible();
});

test("manual planning opens Missions before adding one editable route", () => {
    const { dispatch } = setup(ButtonNames.PLANNER);
    fireEvent.click(screen.getByRole("button", { name: /Manual mission/ }));
    expect(dispatch.mock.calls).toEqual([
        [
            {
                type: JaiaActions.CLICKED_BUTTON,
                buttonName: ButtonNames.MISSIONS_PANEL,
                buttonType: ButtonTypes.PANEL,
            },
        ],
        [{ type: JaiaActions.ADD_MISSION }],
    ]);
});

test("survey planning starts a grid without creating a manual mission", () => {
    const { dispatch } = setup(ButtonNames.PLANNER);
    fireEvent.click(screen.getByRole("button", { name: /Survey mission/ }));
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith({
        type: JaiaActions.CLICKED_BUTTON,
        buttonName: ButtonNames.SURVEY_TOOL,
        buttonType: ButtonTypes.MAP_MODE,
    });
});

test("Map switches the base layer exclusively and retains overlay selections when minimized", () => {
    const { dispatch } = setup(ButtonNames.WORKSPACE_MAP);
    const satellite = screen.getByRole("radio", { name: "Satellite" });
    const natural = screen.getByRole("radio", { name: "Natural Earth" });
    fireEvent.click(satellite);
    expect(satellite).toBeChecked();
    expect(natural).not.toBeChecked();
    fireEvent.click(natural);
    expect(satellite).not.toBeChecked();
    fireEvent.click(screen.getByText("Map overlays"));
    const range = screen.getByLabelText("Hub range");
    const checked = (range as HTMLInputElement).checked;
    fireEvent.click(range);
    click("Map");
    click("Map");
    expect((range as HTMLInputElement).checked).toBe(!checked);
    expect(natural).toBeChecked();
    expect(dispatch).not.toHaveBeenCalled();
});

test("an offline download shows the estimate but cannot be confirmed without enough space", () => {
    const storage = jest.spyOn(offlineLayerManager, "getAvailableDiskBytes").mockReturnValue(0);
    const save = jest.spyOn(offlineLayerManager, "add").mockResolvedValue(undefined);
    setup(ButtonNames.WORKSPACE_MAP);
    fireEvent.click(screen.getByText("Save visible area to hub"));
    fireEvent.change(screen.getByLabelText("Tile source"), {
        target: { value: LayerTitles.OSM_LAYER },
    });
    click("Review download");
    expect(screen.getByText(/Estimated download/)).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent(/exceeds free hub storage/);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    click("Cancel");
    expect(save).not.toHaveBeenCalled();
    storage.mockRestore();
    save.mockRestore();
});

test("Data expands and restores the resized split without remounting the map", () => {
    setup(ButtonNames.TASK_PACKET_FILTER);
    const map = screen.getByTestId("map");
    const divider = screen.getByRole("separator", { name: "Resize workspace panel" });
    const root = map.closest<HTMLElement>(".jcc-workspace");
    fireEvent.keyDown(divider, { key: "ArrowLeft" });
    expect(root.style.getPropertyValue("--panel-size")).toBe("32px");
    click("Full data");
    expect(map).not.toBeVisible();
    expect(screen.queryByRole("separator")).toBeNull();
    expect(screen.getByLabelText("Fleet controls")).not.toBeVisible();
    click("Split view");
    expect(screen.getByTestId("map")).toBe(map);
    expect(map).toBeVisible();
    expect(root.style.getPropertyValue("--panel-size")).toBe("32px");
    fireEvent.doubleClick(screen.getByRole("separator"));
    expect(root.style.getPropertyValue("--panel-size")).toBe("");
});

test("bot path changes survive minimizing and cover Off through Full", () => {
    setup(ButtonNames.WORKSPACE_MAP);
    expect(screen.queryByRole("button", { name: "History" })).toBeNull();
    const length = screen.getByLabelText("Bot paths");
    expect(length).toHaveValue("100");
    click("Lengthen bot paths");
    click("Map");
    click("Map");
    expect(length).toHaveValue("150");
    fireEvent.change(length, { target: { value: "0" } });
    expect(screen.getByLabelText("Shorten bot paths")).toBeDisabled();
    fireEvent.change(length, { target: { value: "Infinity" } });
    expect(screen.getByLabelText("Lengthen bot paths")).toBeDisabled();
});
