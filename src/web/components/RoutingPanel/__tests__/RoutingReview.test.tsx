import { fireEvent, screen } from "@testing-library/react";
import { MissionTask_TaskType } from "@proto/jaiabot/messages/mission";
import { renderRoutingPanel } from "./routing-panel-test-utils";
import {
    coord,
    resetHandlerSingletons,
    squareZone,
} from "../../../context/handlers/__tests__/handler-test-utils";
import { JaiaActions } from "../../../context/jaia-actions";
import {
    handleRerouteMissions,
    handleRestoreOriginalWaypoints,
} from "../../../context/handlers/routing-handlers";
import { exclusionZoneSet } from "../../../data/exclusion_zones/exclusion-zone-set";
import { missionSet } from "../../../data/mission_set/mission-set";
import Mission from "../../../data/mission_set/mission";
import { map } from "../../../openlayers/maps/map";

beforeEach(resetHandlerSingletons);

function setup() {
    const mission = new Mission();
    mission.addWaypoint(coord(41, -72.005));
    mission.addWaypoint(coord(41, -72));
    mission.addWaypoint(coord(41, -71.995));
    mission.getWaypoint(2).getTask().setType(MissionTask_TaskType.DIVE);
    const missionID = missionSet.addMission(mission);
    exclusionZoneSet.addZone(squareZone(41, -72));
    return { mission, missionID };
}

async function click(name: string) {
    fireEvent.click(await screen.findByRole("button", { name }));
}

test("preview overlays a detour and reports skipped tasks without changing the original", async () => {
    const { mission, missionID } = setup();
    const { dispatch } = renderRoutingPanel({ kind: "mission", missionID }, true);
    const count = map.getLayers().getLength();
    const sent = mission.packageMissionForHub("test");
    await click("Preview reroute");
    await screen.findByText(/Skipped original stops · #2 · Dive/);
    expect(screen.getByText(/\(\+\d+ m\)/)).toBeVisible();
    expect(map.getLayers().getLength()).toBe(count + 1);
    expect(mission.packageMissionForHub("test")).toEqual(sent);
    await click("Cancel");
    expect(map.getLayers().getLength()).toBe(count);
    expect(dispatch).not.toHaveBeenCalled();
    expect(mission.isRerouted()).toBe(false);
});

test("applying a mixed set only changes routable missions, restore warns about the conflict", async () => {
    const { mission, missionID } = setup();
    const blocked = new Mission();
    blocked.addWaypoint(coord(41, -72));
    missionSet.addMission(blocked);
    const { dispatch, apply } = renderRoutingPanel({ kind: "missionSet" }, true);
    await click("Preview reroute");
    await screen.findByText(/every waypoint is inside/);
    await click("Apply reroute (1 of 2)");
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith({
        type: JaiaActions.REROUTE_MISSIONS,
        missionIDs: [missionID],
    });
    apply(handleRerouteMissions);
    expect(mission.getSuppressedWaypoints()).toHaveLength(1);
    expect(blocked.isRerouted()).toBe(false);
    await click("Preview restore");
    await screen.findByText(/route crosses an exclusion zone/);
    expect(mission.isRerouted()).toBe(true);
    await click("Apply restore");
    apply(handleRestoreOriginalWaypoints);
    expect(mission.isRerouted()).toBe(false);
    expect(mission.getWaypoint(2).getTask().getType()).toBe(MissionTask_TaskType.DIVE);
});

test("a change to zones invalidates an open preview", async () => {
    const { mission, missionID } = setup();
    const { dispatch } = renderRoutingPanel({ kind: "mission", missionID }, true);
    await click("Preview reroute");
    await screen.findByText(/Skipped original stops/);
    exclusionZoneSet.clearZones();
    await click("Apply reroute");
    expect(screen.getByText(/Preview again/)).toBeVisible();
    expect(dispatch).not.toHaveBeenCalled();
    expect(mission.isRerouted()).toBe(false);
});
