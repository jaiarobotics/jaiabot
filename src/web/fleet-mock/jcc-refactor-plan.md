# JCC interface refactor for 3.y

[SW-2871](https://jaia-innovation.atlassian.net/browse/SW-2871) · `feature/3.y/jcc-refactor-more-inline-with-atak-dev/SW-2871` · Base `3.y` at `2a895fabd`

Use the [interactive mock](jaia-web-v2.html) as the interaction reference. Build the interface in the existing React JCC. Keep one OpenLayers map, one polling loop per data source, and the existing mission, command, and data services. The mock's simulated fleet, timers, route coordinates, and download generators stay in the mock.

## Handoff for December 13, 2026

The workspace is in focused cleanup and validation. The last UI commit is `488373fcc`. The original layout remains the default. Open `?layout=workspace` to resume. On load or refresh both toolbars are visible and the panel is minimized. Select a workspace to open it. Select it again to minimize.

The workspace now includes fleet and individual command review, manual and survey planning, collapsible mission sets, waypoint editing, map layers, offline areas, rerouting, data charts, downloads, offload and adjustable live paths. Playback stays in JDV. Reuse [WorkspaceTheme.less](../jcc/WorkspaceTheme.less) for shared colors and control styles.

All 97 web test suites passed at this checkpoint, with 864 tests passed and 11 skipped. The type check with `--skipLibCheck` and the development build passed. Browser checks covered desktop panels, a two-waypoint mission, command review dialogs and startup at desktop and phone widths. The local preview used simulated telemetry with commands disabled. It was shut down after testing.

### Next steps

1. **Review Missions and Planner first.** Follow [the mission editing checks](#check-mission-editing) at compact and wide panel sizes. Verify that opening, collapsing and hiding a set are easy to distinguish. Check tablet and phone layouts with several sets and long names.
2. **Validate with a command-capable simulator.** Use the [development setup](#development-checks). Compare the active set, target bot IDs and per-mission speeds with the simulator logs. Test loss of control in a second client, reconnects, interrupted offloads and file contents. The local preview cannot verify these outcomes.
3. **Review with operators before a default change.** Run the [release check](#release-check) in both layouts. Record any confusing steps and add regression coverage as issues are fixed.

## Try the JCC workspace

On the feature branch, open the running JCC with `?layout=workspace` appended to its URL. The default local address is [http://127.0.0.1:40001/?layout=workspace](http://127.0.0.1:40001/?layout=workspace). Remove the query parameter to return to the original layout. This is the operational JCC with the same commands and permissions as the default view. Use a simulator for evaluation.

The left column lists hubs and bots vertically. Select **Fleet** for a health summary, or select a unit to open its details beside the list. Tap the same unit again to close it. On narrower screens the right panel temporarily minimizes during inspection and returns when the details close.

Fleet commands and workspace tools are on the right. Missions opens the mission set editor, Planner offers manual and survey missions, Data opens task packet charts and downloads, and Offload shows bot-to-hub transfers and retries. Map holds base maps, overlays, obstacle zones and offline maps. Tools includes activation, measurement and help. Undo appears after Map when an edit can be undone.

### Operator review

Use simulated telemetry. Start with the panel minimized and let the operator try each task before giving hints. Repeat at phone width. Record the first tap, any wrong selection and where the operator needed help.

| Ask the operator                                                           | Check                                                                                                                                                |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Which fleet is connected? Which bot needs attention?                       | The header identifies the fleet and hub link. The amber or red ring matches the bot tile, even when the marker is selected.                          |
| Which bot is active, idle or waiting for pickup? How much battery remains? | Read the activity and charge from the left column. A disconnected bot shows Offline and hides stale charge.                                          |
| Which bots would receive Start? Where would you activate an idle bot?      | Open the Start review and cancel. The review identifies unavailable bots and distinguishes individual activation from **Tools → Activate all bots**. |
| Move a waypoint and undo the change.                                       | Find **Undo** after Map without opening Tools. Check the waypoint returns to its previous position.                                                  |
| Clear the panel and return to the edit.                                    | The grip disappears on minimize. Reopening the workspace preserves the draft.                                                                        |

### Check data visualization (5A)

Open **Data** with task packets loaded. Tap the edge chevron to minimize the panel. Tap **Data** to reopen it. Drag the grip beside it to resize, or use its arrow keys. Double-click it or press Enter to reset. Switch between **Full data** and **Split view**. Select a dive on the map or a chart and check that the same bot and time are highlighted. Depth is the depth achieved. Temperature and salinity are unweighted means of the available measurement values for each dive. Missing readings leave gaps.

Filter by bot and open **Mission & time** to narrow the selection. Check that **KMZ** and **CSV** use only matching included packets. **CTD** requests all available hub profiles, even when the filtered selection is empty.

### Check data offload (5B)

Open **Offload**. Check the hub, queue position and progress for each transfer. At 100% the transfer stays in **Finalizing** until the hub reports success or the bot reaches post-deployment idle. Use **Offload ready bots** to review a subset, or **Offload** beside one bot. Confirm that disconnected, active and queued bots are unavailable. Change a selected bot's state before confirming and check that the review refreshes without sending.

Use **Retry** on a failed bot and confirm its ID. A sent request acknowledges submission only. Watch the queue for the result. Test a partial failure and a dropped hub link. **Download to this device** exports KMZ and CSV for all included packets in the loaded dates. Choose **View data** for filtered exports. CTD always requests the available hub profiles.

### Check live bot paths (5C)

Open **Map → Bot paths**. Shorten or lengthen the 100 m trail, choose **Full** for the continuous track or **Off** to hide it. The workspace keeps the latest 3,600 valid positions per bot in the current tab. A gap over 30 seconds breaks the path. Reloading clears the session.

Minimize and reopen **Map** to check that the length stays selected. Toggle the bot overlay and confirm that the markers and paths hide and return together.

### Check maps and routing

Open **Map** and switch between Streets, Satellite, NOAA charts and Natural Earth. Check that the street map falls back to Natural Earth on startup without internet. Toggle a saved layer and a mission overlay independently. Pan and zoom, then choose **Save visible area to hub** and review the source, tile count and estimated download. Check available hub storage before saving. Test a partial download, cancel a transfer and import a GeoTIFF on a test hub.

Create a three-stop manual mission with a dive at stop 2. In **Map → Obstacle zones**, draw a polygon around that stop. Open **Planner → Zone conflict → Preview reroute**. Compare the dashed cyan legs with the original route. The distances count legs between stops for one pass. Check the skipped dive, cancel and verify the original route. Repeat and apply the change, then preview restoring the original waypoints and check the conflict warning. Use **Undo** below Map and check the route in Missions. Compare a running bot's transmitted plan before and after the edit.

### Check command targeting

In the simulator, choose **Start fleet** or **Stop fleet**. Review the checked bot IDs and the reason beside each unavailable bot. Clear the selection and pick a subset. Check that the final button names the one bot or shows the selected count. Cancel while editing a survey and verify the draft is still there.

Open a bot's details to start or stop just that bot. Fleet starts skip low batteries. An individual start requires an explicit override in that case. Compare the per-bot results with simulator logs. A sent command still needs a status update to verify what the bot did.

Try changing control in a second client before confirming, then during a batch. Verify no further requests go out after JCC detects lost control. If a selected plan or its warnings change before confirmation, review the updated list and confirm again. Newly eligible bots should stay unchecked.

### Check mission editing

Start a manual mission in Planner. Tap the map to place three waypoints. Drag the middle pin and check both leg distances, then Undo. Tap the pin to open its task and the action menu. Choose Add before or Add after, then tap the new location. Expand a mission in Missions for the full waypoint list, including distances hidden on crowded map legs. A generated detour stays read-only.

Assign two bots to one mission. Give a second mission a different transit speed. Check that each plan's station-keeping speed matches its own transit speed. Create a survey in a new set and confirm the original set remains available. Switch back, collapse and reopen the set, then toggle map visibility independently. Only the active set supplies plans for Start fleet.

Use **Save** on the active set and **Load** above the list. Verify waypoint order, tasks and speeds, then review assignments because JCC assigns available bots on import. Try **Combine** and verify the saved source sets remain available.

## Interaction reference

Open `src/web/fleet-mock/jaia-web-v2.html` directly in a browser. Try Fleet → Fleet → Missions → Missions → Missions. Check the [desktop](jaia-web-v2-minimized.png) and [phone](jaia-web-v2-minimized-phone.png) views. Both toolbar columns stay visible while minimized. Only an open workspace has a selection highlight.

**First review.** Minimize and restore a survey with a grid, then repeat with a waypoint editor. Check that the grid, selection and draft survive. Defer new command targeting and route changes until the first layout review.

| Where to start                                                                                                                             | Change or verify                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [App.tsx](../jcc/App.tsx) and [App.less](../jcc/App.less)                                                                                  | Put the opt-in layout inside the existing provider. Keep the map, global warnings, and notifications outside the workspace switch.                                                  |
| [Context types](../types/context-types.ts), [actions](../context/jaia-actions.ts), and [action registration](../context/action-configs.ts) | Give the workspace and layout mode separate state. Keep layout state local to Workspace and outside mission undo. Cover repeated selection, direct switches, and full map in tests. |
| [ButtonList](../components/ButtonList/ButtonList.tsx) and [NodeList](../components/NodeList/NodeList.tsx)                                  | Preserve the existing command and node handlers. Give each workspace an accessible name and expanded state. Keep keyboard focus visible when the selection highlight clears.        |
| [Map](../components/Map/Map.tsx) and [polling](../jcc/index.tsx)                                                                           | Check map size and pointer coordinates after resizing. Count listeners and status requests before and after repeated toggles.                                                       |

### Development checks

Run from `src/web` in the configured checkout. The focused tests cover the workspace and the components it reuses.

```sh
npm test -- --ci --runInBand --runTestsByPath jcc/__tests__/Workspace.test.tsx jcc/__tests__/MissionCommandButton.test.tsx context/handlers/__tests__/selection-handlers.test.ts components/Map/__tests__/Map.test.tsx components/MissionsPanel/__tests__/MissionsPanel.test.tsx jcc/__tests__/polling.test.ts
./node_modules/.bin/tsc --noEmit --skipLibCheck
npm test -- --ci --runInBand
./node_modules/.bin/webpack --mode development --env OUTPUT_DIR="$(mktemp -d)"
```

For interactive work, use the [simulation setup](../../doc/markdown/page030_configuration.md) in a configured simulator environment and the [web launcher](../run.sh) from `src/web`. With its defaults, `./run.sh` serves JCC at `http://127.0.0.1:40001/` and expects the simulator REST API on port 9092. Confirm the simulator connection before exercising commands.

**Baseline at the branch point.** The development build and 87 Jest suites passed, with 776 tests passed and 11 skipped. The application type-check passed with `--skipLibCheck`. Plain `tsc --noEmit` reported missing `arcgis-rest-api` and `topojson-specification` declarations in OpenLayers and a missing `JSX` namespace in `react-joystick-component`. The Flask test client served the JCC page and assets with a temporary tile cache and the GeoTIFF watcher disabled. Live simulator checks remain open.

## First review — the layout with real fleet status

An operator should be able to open Fleet, identify a bot that needs attention, inspect it, minimize to [two toolbars](jaia-web-v2-minimized.png), and reopen the same view. The map should stay centered and telemetry should continue updating throughout.

1. Add an opt-in layout at [App.tsx](../jcc/App.tsx) under the existing context provider. Keep the map, connection warnings, notifications, simulation indicator, take-control flow, and remote control available. Mount one layout at a time. Leave the existing layout as the default during evaluation.
2. Add presentation state for the current workspace, panel size, and display mode. Keep that separate from the selected node, selected waypoint, and map editing mode. Connect the existing panels to Fleet, Missions, Planner, Data, and Offload before redesigning their contents.
3. Reuse [NodeList](../components/NodeList/NodeList.tsx), bot and hub details, and the existing command buttons. Start with existing command behavior. Keep Activate, Undo, Measure, Rally, Help, and Settings reachable.
4. Test the transitions below with the simulator, including a phone, a tablet, and desktop. Check that map hit targets still line up after resizing, that one click generates one event, and that changing layouts sends no commands.

| Operator action                              | Expected result                                                                                                            |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Tap the active workspace or the edge chevron | Hide the content panel and selection highlight. Keep the fleet list on the left and commands above the tools on the right. |
| Tap the same workspace again                 | Restore the previous view, including expanded mission rows, filters, edits, and scroll position.                           |
| Tap a different workspace                    | Open it directly. Handle any unsaved work explicitly before leaving an editor.                                             |
| Select Full map                              | Hide both toolbars. Keep a visible way back and preserve the map view.                                                     |
| Choose a bot or hub                          | Open that unit's details with the target clearly named. Keep fleet commands visually separate.                             |

Minimizing must bypass the cleanup in [handleClickedButton](../context/handlers/selection-handlers.ts). That handler can reset a waypoint, a selected packet, a survey grid, or a zone edit. Local display state in [Workspace](../jcc/Workspace.tsx) keeps these changes out of mission undo. Keep the map mounted and resize its viewport when the panel changes.

## Subsequent reviews

The [base map picker](jaia-concept-map.png), [offline area](jaia-concept-offline.png), [zone conflict](jaia-concept-conflict.png), and [reroute preview](jaia-concept-preview.png) are static design proposals. Use the [current routing behavior](../../doc/markdown/page113_obstacle_avoidance.md) as the reference for what happens when a plan changes.

| Order | Deliverable                                      | Acceptance check                                                                                                                                                                                                                                                                                                     |
| ----- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2     | Fleet and individual commands                    | The confirmation lists actual target IDs and explains unavailable bots. Reuse existing control ownership, command availability, battery checks, route warnings, and command dispatch. Verify single-bot, selected-bot, and fleet requests against simulator logs, including a change of control during confirmation. |
| 3     | [Missions](jaia-web-v2-missions.png) and Planner | Show status, name, and assigned bots first. Expand for progress, routes, and tasks. Support manual and survey creation, drag in edit mode, tap for before/after/delete/settings, and leg distances. Verify undo, save/reload, unassigned routes, and partially started surveys.                                      |
| 4     | Maps and routing                                 | Move existing layer choices, saved areas, hub storage, and GeoTIFF imports into Map. Show exclusion-zone conflicts in Planner. Preview the distance change and skipped tasks before applying a reroute. Verify restore and offline fallback. A zone edit must leave a running bot's transmitted plan unchanged.      |
| 5     | Data and Offload                                 | Add resizable charts and linked sample selection. Show KMZ, CSV, and CTD downloads with their actual scope. Keep bot-to-hub transfers, progress, and failures separate from downloading files to the operator's device. Test empty, partial, and failed transfers.                                                   |
| 6     | Live bot paths                                   | Adjust path length in Map. Check that a reconnect after a long gap starts a fresh trail.                                                                                                                                                                                                                             |

## Decisions that protect existing behavior

- **Assignments.** [MissionsManager](../data/missions_manager/missions-manager.ts) maps each bot to at most one mission in the active set. Multiple bots can share a mission. Keep the distinction between a saved plan and the mission the bot reports running.
- **Downloads.** [DataOffloadPanel](../components/DataOffloadPanel/DataOffloadPanel.tsx) uses included packets for KMZ and CSV. The [CTD request](../utils/download/download.ts) currently targets the hub's available profiles. Label that scope until filtered CTD export is supported.
- **Scope.** Keep historical playback in JDV. Server-side track storage is deferred. JCC still supports filtered dive charts and downloads.

## Release check

Add Jest and React Testing Library coverage beside the changed components and handlers. Run the web tests and development build, then exercise the simulator with a second client, a connection loss and recovery, and a long-running session. Compare outbound commands and exported files with the current JCC for equivalent inputs.

Before changing the default, ask operators to identify an unhealthy bot, create a survey, inspect a reading, offload and download data, and explain who will receive a command before confirming it. Record wrong selections and points where they need help. Keep the original layout available until those checks pass.
