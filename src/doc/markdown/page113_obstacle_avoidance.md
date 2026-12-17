# Obstacle Avoidance in the JCC

Operators draw **exclusion zones** on the map: areas a bot must not enter. The JCC shows which
missions cross a zone and, when the operator asks, reroutes them around the zones before they are
sent. Bots know nothing about zones; they run exactly the MissionPlan they are sent.

This page covers what the feature does, how the code is arranged, and the rules that are easy to
break when changing it. It assumes the action, dispatch, handler and context model described in
[Developing with React Context](page111_developing_with_react_context.md).

## 1. What it does

**Zones are used as drawn, with no safety margin added.** Detours are planned 2.5 m clear of a
zone where there is room, and up to its edge where there isn't. A bot can run about 5 m inside a
turn, plus GPS error. Draw each zone with the margin the site needs built in.

- **Editing never reroutes.** Adding, moving or deleting waypoints, and drawing, editing or
  loading zones, never run the router or add detours, and no dialog opens. Deleting the first
  or last waypoint also removes the detours left at that end.
- **Status is shown, not stored.** Each mission header has a routing-status icon: red when the
  route crosses a zone, amber when suppressed waypoints are clear again so a reroute would bring
  them back, and unfilled otherwise, so a mission that needs attention is the only filled icon in
  the list. The "Mission Set" title has a full-size one for the whole set, white when clear and
  centred over the missions' icons. On the map, a waypoint inside a zone is drawn red, in the
  mission being edited too, unless it is a running bot's target. All of it is recomputed from
  the missions and zones as they are now.
- **The status icons are buttons.** Unlike most status indicators in the JCC, tapping an icon
  opens the routing panel in place of the Missions panel: a
  mission's icon opens it for that mission, and the set's icon for the whole set. The routing
  panel is the only way into Reroute and Restore; there are no separate Reroute or Restore
  buttons. Every mission shows its icon, even when the route is clear, and it is disabled while
  the mission has no waypoints.
- **The map only pans and zooms while the routing panel is open.** Close opens the Missions
  panel again.
- **Reroute is an explicit action**, from the routing panel for a mission, or for the whole set.
  It starts from the operator's original waypoints, suppresses the ones inside a zone and adds
  detour waypoints around the zones. **Restore original waypoints** removes the detours and
  brings the suppressed waypoints back. Each action is one undo entry, even for the whole set,
  and the panel reports what it did. The set's report is one line that counts the missions
  that could not be rerouted; a mission's own Reroute says why.
- **Adding a point inside a zone asks first; moving a waypoint there does not.** Adding a
  waypoint, a rally point or a survey corner inside a zone asks the operator to confirm; Cancel
  dispatches nothing. A waypoint moved into a zone, by tap to move or the waypoint panel, just
  turns red, as does its mission's status icon, and Run warns before it is sent. Appending
  past the waypoint limit is refused. The limit counts detours, which are sent, and suppressed
  waypoints, which Restore brings back.
- **Run and Run all warn, and never block,** when a route crosses a zone, when a repeating
  mission's return leg crosses one, when the bot's straight path to its first waypoint crosses
  one, or when the bot is inside one.

## 2. Design principles

These decisions shape the code. They are deliberate; changing one is a design change, not a fix.

**Waypoints change only through an operator action:** a direct edit, a reroute, or restoring the
original waypoints. A zone edit never adds, moves, deletes or flags a waypoint, and no edit opens
an avoidance dialog, apart from the confirmation when a point is added inside a zone.

**Only `Mission` sets the flags and markers, and only `Mission` changes its waypoint list.**
Accessors return `readonly Waypoint[]`, and `Waypoint` has no setters, so the compiler enforces
this. `addWaypoints` copies only location and task, so flags on a waypoint built elsewhere never
reach a mission.

**Reroute always starts from the original waypoints.** That is what makes an operator's edit
survive the next reroute, and what drops detours that are no longer needed. Reroute is always
available for that reason: status cannot tell when a detour has become unnecessary without
running the router.

**Status is derived, never stored.** Whether a mission crosses a zone depends on the zones as
they are now, so there is nothing stable to persist. The same goes for blocked waypoints, which
are worked out when the mission layer draws.

**Each reroute or restore is one tracked action and one undo entry,** even for the whole set.

**The reroute report is screen state.** `rerouteReport` in `JaiaContextType` is kept out of undo
snapshots, and Undo clears it. The routing panel shows it only after its own action, so a
reopened panel never shows an old report. It is headed "Last reroute" or "Last restore" because
it is a record of that action: a mission deleted from the bot details while the panel is open
leaves the report as it was.

**The routing panel is a panel like any other.** Its target (a mission, or the set) is kept on
`jaiaGlobal` beside the selected waypoint, and the map lock is a map mode,
`MapModes.ROUTING`, set with it, as the Survey tool does. The panel, its target and the map
mode are in undo snapshots together, so Undo can bring the routing panel back, showing current
status and no report, as Undo does for every panel.

**The operator decides what is sent.** Run sends exactly the visible waypoints. Crossing a zone
is a warning, never a refusal.

## 3. Terms

| Term                | Meaning                                                                                                                                                                                                         |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Blocked waypoint    | A waypoint inside a zone. Derived, by `isLocationBlocked`.                                                                                                                                                      |
| Detour waypoint     | A waypoint a reroute added. It cannot be selected or edited. A flag on the waypoint.                                                                                                                            |
| Suppressed waypoint | A blocked waypoint a reroute took out of the path. It stays in the mission with its task, but is not drawn and not sent. A flag on the waypoint.                                                                |
| Visible waypoints   | The mission's waypoints without the suppressed ones: what the map shows and exactly what is sent.                                                                                                               |
| Original waypoints  | The waypoints without detours, with the suppressed ones included: what the operator or survey planner made. Derived, never stored as a copy. Reroute's input.                                                   |
| Waypoint number     | A waypoint's position among the visible waypoints, detours included. The one numbering everywhere: map markers, waypoint panel, routing panel and the bot's target waypoint. Suppressed waypoints have none.    |
| Routing status      | Whether the visible route crosses a zone, how many waypoints are suppressed, and how many of those are clear again. Derived at render.                                                                          |
| Clear again         | A suppressed waypoint that is no longer blocked, because a zone moved or was deleted.                                                                                                                           |

## 4. Data model

**The flags and markers live on each waypoint, and only `Mission` sets them.**
`data/waypoints/waypoint.ts` has two types:

- `Waypoint`, the interface every caller outside `Mission` sees: location, task, `getIsDetour()`
  and `getIsSuppressed()`, and no setters. Segment and lane markers are not on it; outside code
  reads segments through `Mission.getSegments()`.
- `MissionWaypoint`, the class `Mission` holds, with the marker getters and every setter.

`Mission` keeps one array of `MissionWaypoint`s in mission order and returns read-only
`Waypoint` views of it:

| Accessor                           | Returns                                                                        |
| ---------------------------------- | ------------------------------------------------------------------------------ |
| `getWaypoints()`, `getWaypoint(n)` | Visible waypoints, by waypoint number                                          |
| `getOriginalWaypoints()`           | Original waypoints                                                             |
| `getSuppressedWaypoints()`         | Suppressed waypoints                                                           |
| `getWaypointNum(waypoint)`         | A waypoint's current number, or `undefined` if it is suppressed                |
| `isRerouted()`                     | Whether the mission has detours or suppressed waypoints (what Restore acts on) |

Every change to the waypoint list, the flags or the markers goes through a named `Mission`
operation, such as `addWaypoint`, `addWaypoints`, `moveWaypoint`, `deleteWaypoint`,
`setWaypointTask`, `setLaneStart`, `revertWaypoint` and `appendWaypointsFrom`. A task's settings
are edited on the `Task` object the waypoint returns. The two operations that belong to this
feature:

- `reroute(steps)` takes one router step per original waypoint (suppress it or not, and the
  detours after it). It drops the old detours, sets the suppressed flags and inserts the new
  detours, and returns counts of what changed. It leaves the mission unchanged if the result
  would exceed the waypoint limit.
- `restoreOriginalWaypoints()` drops every detour and clears every suppressed flag.

**Segments are markers, not indices.** The first segment's settings (speed, SRP) live on
`Mission`; each later segment's sit on the waypoint that starts it, and lane starts are a flag
on the waypoint. Markers never go on detours. Deleting a waypoint that carries a marker moves the
marker to the next original waypoint, or drops the segment if that one already starts a segment.

**The MissionPlan is built at send,** in one pass over the stored waypoints
(`Mission.buildPlan`), so segment indices always count the goals sent with them:

- suppressed waypoints are skipped, and a marker they carry moves to the next goal sent;
- a run of detours joins the segment and lane of the operator waypoint after it, so a segment or
  lane start opens at the first detour of the run. The bot switches segment settings on the leg
  into a segment's first goal, and the detours replace that leg;
- the result starts at goal 0, has strictly ascending segment starts, and never sends an empty
  segment.

**Saved formats.** Mission sets are version 2.2: the flags and markers are saved on each
waypoint, with no index-based segments. Older files are migrated on load by
`SNAPSHOT_MIGRATIONS` in `mission-set-storage.ts`; a version that is neither current nor in the
migration chain is refused. Zone sets are version 1.0, in files and on the hub, and an unknown
version is refused.

## 5. Code layout

```mermaid
flowchart TD
    subgraph UI["Components"]
        ICON["Status icons<br/>MissionRoutingButton, MissionSetRoutingButton"]
        DLG["Routing panel<br/>Reroute, Restore and report"]
        PLACE["usePlacementCheck<br/>Map.tsx"]
        RUN["Run and Run all<br/>start dialogs"]
    end

    subgraph UTIL["utils/routing/"]
        ROUTER["router.ts<br/>buildZoneGeometry, autoRoute,<br/>isLocationBlocked, routeNeedsBypass"]
        STATUS["routing-status.ts<br/>getRoutingStatus, getRoutingLevel,<br/>getRouteWarnings"]
        PLACEMENT["placement.ts<br/>checkPlacement"]
    end

    H["routing-handlers.ts<br/>handleRerouteMissions,<br/>handleRestoreOriginalWaypoints"]
    M["Mission<br/>reroute, restoreOriginalWaypoints"]

    ICON -- "at render" --> STATUS
    DLG -- "at render" --> STATUS
    RUN -- "when the dialog opens" --> STATUS
    PLACE --> PLACEMENT
    STATUS --> ROUTER
    PLACEMENT --> ROUTER
    DLG -- "REROUTE_MISSIONS,<br/>RESTORE_ORIGINAL_WAYPOINTS" --> H
    H --> ROUTER
    H --> M
```

Only the reroute handler runs the A\* search. Everything drawn at render uses the cheap point and
segment tests against the zones.

| Where                                                                                  | What                                                                                                                                                                                                     |
| -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `utils/routing/router.ts`                                                              | `buildZoneGeometry` projects each zone, and caches each zone's shape. `autoRoute` routes original waypoints into steps for `Mission.reroute`. Point and leg tests.                                       |
| `utils/routing/routing-status.ts`                                                      | `getRoutingStatus` and `getRoutingLevel` for the icons and the panel; `getRouteWarnings` for Run.                                                                                                        |
| `utils/routing/placement.ts`                                                           | `checkPlacement`: allowed, confirm (inside a zone) or refused (waypoint limit), with the message.                                                                                                        |
| `context/handlers/routing-handlers.ts`                                                 | The two tracked actions. Each stores one `RerouteOutcome` per mission with waypoints in `rerouteReport` and keeps the waypoint selection on the same waypoint.                                           |
| `types/routing-types.ts`                                                               | `RoutingResult`, `RerouteOutcome`, `RoutingAction`.                                                                                                                                                      |
| `components/MissionsPanel/MissionStatusIcon/`                                          | The status icon that is also a button: its colour gives the level, a tap runs its handler. Reusable for other header statuses.                                                                           |
| `components/MissionsPanel/MissionsList/MissionRoutingButton/`                          | A mission's icon, which opens the routing panel for the mission.                                                                                                                                         |
| `components/MissionsPanel/MissionSetRoutingButton/`                                    | The set's icon, which opens the routing panel for the set.                                                                                                                                               |
| `components/RoutingPanel/`                                                             | The routing panel: a mission view and a set view, the wording (`routing-text.ts`), the action hook with its spinner, the action button.                                                                  |
| `components/PlacementDialog/PlacementDialog.tsx`                                       | The confirm and refuse dialog, and `usePlacementCheck`, which adding a waypoint, rally point or survey corner uses.                                                                                      |
| `components/__buttons__/Start*Button/`                                                 | The Run warnings, computed when the start dialog opens.                                                                                                                                                  |
| `openlayers/layers/vector/mission-layer.ts`, `openlayers/features/waypoint-feature.ts` | Red blocked waypoints and numbered detours. The ghost layer is never coloured.                                                                                                                           |

## 6. Events, actions and handlers

| Operator event                                 | Action                                    | Handler                          | Undo entry           |
| ---------------------------------------------- | ----------------------------------------- | -------------------------------- | -------------------- |
| Add or move a waypoint                         | `ADD_WAYPOINT`, `MOVE_WAYPOINT`           | `waypoint-handlers.ts`           | yes                  |
| … typed as lat/lon, each keystroke             | `PREVIEW_WAYPOINT_MOVE`                   | `waypoint-handlers.ts`           | no                   |
| … added inside a zone, cancelled               | none: checked before dispatch             | none                             | no                   |
| Place a rally point or survey corner in a zone | as usual, once confirmed                  | as usual                         | as usual             |
| Draw, edit, delete or load zones               | the zone actions                          | `exclusion-zone-handlers.ts`     | yes                  |
| Tap a status icon                              | `CLICKED_BUTTON` with `ROUTING_PANEL`     | `handleClickedButton`            | no                   |
| Close the routing panel                        | `CLICKED_BUTTON` with `MISSIONS_PANEL`    | `handleClickedButton`            | no                   |
| Reroute, or Reroute all                        | `REROUTE_MISSIONS` with the mission IDs   | `handleRerouteMissions`          | one for all missions |
| Restore original waypoints, or Restore all     | `RESTORE_ORIGINAL_WAYPOINTS` with the IDs | `handleRestoreOriginalWaypoints` | one for all missions |
| Run or Run all                                 | `SENT_COMMAND`, after the start dialog    | `handleSentCommand`              | no                   |

A waypoint's typed lat/lon moves it on each keystroke, untracked; Enter, or focus leaving both
fields, dispatches `MOVE_WAYPOINT`, so the whole edit is one undo entry. A value that is not a
number moves the waypoint back where typing started. The panel's Done commits a typed location
the same way before it closes; its Cancel discards it.

Zone edits change only the zone set; they redraw the mission layer so the red waypoints follow
the zones, and status is recomputed at render. Loading a mission set or a zone set loads it as
is: nothing is rerouted.

## 7. Invariants to keep when changing the code

Each of these is easy to break with a change that compiles and passes most tests. Each says what
goes wrong if it is ignored.

**A waypoint inside a zone needs its own test.** The leg test skips a zone when either end of
the leg is inside the zone, treating the leg as unroutable rather than blocked.
`routing-status.ts` tests the waypoints and the legs separately. _If ignored:_ a status check
built on the leg test alone shows a route as clear while one of its waypoints sits in a zone.

**Zones are never changed in place.** Every zone edit stores a new zone object, and load and undo
build new ones. `buildZoneGeometry` caches each zone's shape in a `WeakMap` keyed by the zone
object. `ExclusionZone` is `readonly` down to its coordinates, so the compiler catches most
attempts. _If ignored:_ the zone's old shape stays in use, and placement, status, colouring and
routing all test against a zone that is no longer there.

**One projection, Web Mercator, for every zone test.** Placement, suppression, status and
routing all use the shapes `buildZoneGeometry` builds, in the projection the map draws zones in.
Lengths in metres (the A\* cell, the grid padding, clearances) are converted at the local
latitude. _If ignored:_ a test that projects on its own disagrees with the drawn outline near its
edge, so a point can be red on the map but added without confirmation, or the reverse.

**The planning clearance is inflated, then simplified, with the distance kept.** The A\* search
first plans 2.5 m clear of each zone. Clipper2's decimal functions inflate by the clearance plus
a tenth of it, then simplify with a tolerance of a tenth. _If ignored:_ simplifying first, or the
integer functions, which round to whole metres, let corners come closer than the clearance.

**A leg out of or into a waypoint inside a zone's planning clearance is tested by distance:
it may never come closer to that zone than the waypoint is.** Every leg from such a waypoint
crosses the clearance's outline or runs inside it, so the outline test would reject them all.
Other zones still get the full clearance. _If ignored:_ the detour keeps the grid cell the search
started from, which can lie behind the waypoint, and the route doubles back.

**A detour is kept only if every leg of it passes the leg test the status icons use.** The A\*
search does not test every step it takes: a grid step can cut a zone's corner, and a leg whose
ends are both inside the planning clearance never crosses its outline. _If ignored:_ Reroute
reports a mission rerouted while its status icon stays red, and rerouting again gives the same
detour.

**Legs around the same zone share one search lattice,** offset half a cell from the first vertex
of the first zone the leg crosses, and counted from that origin. _If ignored:_ each grid starts
wherever its leg's box does, so parallel lanes round the same corner at points up to a cell
apart.

**Size the search grid from the blocking zones, but test against every zone reaching into it.**
_If ignored:_ sizing it from the whole zone set makes the search area scale with the distance
between unrelated zones, up to tens of millions of cells; narrowing the collision test to the
blocking zones lets a detour pass straight through a zone it only goes near.

**A selection never outlives a renumbering.** The selected waypoint is stored by number. Reroute
and restore find its new number with `getWaypointNum`, and clear the selection, closing the
waypoint panel, only when the reroute suppressed it. _If ignored:_ a new operation that
renumbers waypoints leaves the waypoint panel editing a different waypoint.

**Status icons sit over the mission's accordion header, not inside it.** MUI renders
`AccordionSummary` as a native `<button>`, and a button cannot contain another one. The icons
are laid over the summary in `.mission-accordion-header`, which passes taps through to the
summary everywhere except on an enabled icon, so tapping a disabled icon still opens or closes
the accordion. _If ignored:_ a tap on the icon also toggles the accordion, or never reaches the
icon.

**Loading a zone set is one tracked action, and the set's name travels in its snapshot.** _If
ignored:_ undo can leave one set's name over another set's zones, and the next save overwrites
the wrong set.

## 8. Producing an unroutable route

**"No way around the zones": build a closed box out of four rectangular zones and put a waypoint
inside it.** The interior belongs to no zone, so the waypoint is not blocked, but the walls seal
it in. Two walls with a narrow gap don't work: the router goes round them. A single convex zone
never does: the search grid always covers the blocking zones plus padding.

**"The new route exceeds the waypoint limit": approve a survey and draw a zone across it.**
Surveys are sized against the same 80-waypoint limit, so the detours push them over.

## 9. Known limits

**Routing cost grows with the area searched.** Grid cells are a fixed 5 m, so doubling a zone's
width quadruples the work. On a development machine, one blocking zone and one leg take about
290 ms for a 1 km zone, 1.1 s for 4 km and 2.1 s for 6 km. The search is synchronous, runs once
per blocked leg per mission, and twice per leg when the first clearance fails. A tablet is
several times slower. A ceiling on grid cells reports the leg unroutable instead of freezing.
The remedy is a cell size that scales with the search area. A zone narrower than a cell can then
slip between cell centres, and the check of each detour reports that leg as unroutable.

**Some legs are not routed.** The bot's leg to waypoint 1 is not routed, because the bot moves
and a detour planned in advance would be stale; Run warns when that straight leg crosses a zone.
A repeating mission's return leg (last waypoint back to waypoint 1) is not routed either, because
a mission's goals are the same on every pass, so a detour would also be driven at the end of the
last pass. Run warns when it crosses a zone, with a tip to add waypoints at the end of the
mission. Waypoints added that way are driven on every pass too, and the bot then finishes at the
last of them, but the operator chooses that. The leg to a rally point is not checked.

**Route checks use waypoints, not the paths driven during tasks.** The status icons, the Run
warnings and Reroute test straight legs between waypoint locations, and the routing code never
reads a task. After a constant-heading task the bot starts the next leg from where the track
ended. The map draws that track and that leg, but neither is tested against the zones, and a
detour after that waypoint is planned from the waypoint. Station keeping and drift after a dive
are not tested either. A track's end is a prediction, time and speed along the heading, with
nothing for wind or current. Testing these paths would be a new feature.

**A zone can be made to cross itself.** Vertices are appended, as waypoints are, because
targeting an edge on a tablet is unreliable. Appending far from the closing edge makes a
bow-tie. The router handles it, but the area excluded is not the one the operator meant.

**A reroute that changes nothing still records an undo entry.** The reducer saves history for
every tracked action, so after a reroute that leaves the missions as they were ("no detours
needed", or "Not rerouted"), the next toolbar Undo appears to do nothing. Skipping it needs a way
for a handler to tell the reducer not to save history.

**A route can run close to a zone after a waypoint placed close to it.** A leg leaving a
waypoint inside the 2.5 m planning clearance may run along the zone at the waypoint's own
distance, for as long as the detour needs, instead of stepping out to 2.5 m.

**Missions routed around the same corner share detour points.** Their markers stack and only the
top one's number shows: the edited mission's, then the selected bot's, then the highest mission
ID's. A mission that passes the same point twice shows only the later number. Bots running those
missions at the same time are sent to the same point.

**Zones across ±180° longitude** project to a shape spanning the globe in their latitude band,
so waypoints anywhere in that band count as blocked.

**Jest mocks Clipper2**, so no test runs the real clearance inflation. Corner and rounding
behaviour is checked in the browser.

**Every redraw tests every route and waypoint against every zone.** It is estimated at well under
a millisecond for typical sets and roughly 5–20 ms at the limits (20 missions of 80 waypoints, 10
zones), unmeasured. A bounding-box check per zone would skip most of the work if a profile ever
shows it.

*This documentation partially produced by LLM AI*
