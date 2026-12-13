import * as ReactDOM from "react-dom/client";
import App from "./App";
import { sessionTracks } from "./history/tracks";
import {
    DATA_MODEL_POLL_TIME,
    GITHUB_POLL_TIME,
    INTERNET_POLL_TIME,
    METADATA_POLL_TIME,
    TASK_PACKET_POLL_TIME,
} from "../utils/constants";
import { pollGitHub, pollInternet, pollMetadata, pollStatus, pollTaskPackets } from "./polling";
import { fallBackToNaturalEarthWithoutInternet } from "../openlayers/layers/tile/base-map-fallback";

const workspaceLayout = new URLSearchParams(window.location.search).get("layout") === "workspace";
const pollFleet = () => pollStatus(workspaceLayout ? sessionTracks : undefined);

// Make initial calls
pollFleet();
pollTaskPackets();
pollMetadata();
pollGitHub();
// Only after the first check: a later one that times out on a slow link mustn't change the map under the operator
pollInternet().then(fallBackToNaturalEarthWithoutInternet);

// Start intervals
const statusInterval = setInterval(pollFleet, DATA_MODEL_POLL_TIME);
const taskPacketInterval = setInterval(async () => pollTaskPackets(), TASK_PACKET_POLL_TIME);
const metadataInterval = setInterval(async () => pollMetadata(), METADATA_POLL_TIME);
const gitHubInterval = setInterval(async () => pollGitHub(), GITHUB_POLL_TIME);
const internetInterval = setInterval(async () => pollInternet(), INTERNET_POLL_TIME);

let element = document.getElementById("root");
const root = ReactDOM.createRoot(element);
root.render(<App workspaceLayout={workspaceLayout} />);

// Prefetch Plotly in the background immediately after app renders.
// It is only used by DepthMap3D but we want it ready before the user opens that panel.
import(/* webpackPrefetch: true */ "plotly.js-dist");

import.meta.webpackHot?.accept();
