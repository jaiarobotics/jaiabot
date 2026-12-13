import { useState } from "react";
import { TaskPacket } from "@proto/jaiabot/messages/jaia_dccl";
import { error } from "../../utils/notifications";
import DataOffloadQueue from "./DataOffloadQueue/DataOffloadQueue";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import { Accordion, AccordionDetails, AccordionSummary } from "@mui/material";

import { taskPackets } from "../../data/task_packets/task-packets";
import { getCSV, getCSVFilename } from "../../utils/download/csv-export";
import { getKMZ, getKMZFilename } from "../../utils/download/kmz-export";
import { downloadFile, getCTDFiles } from "../../utils/download/download";

import "./DataOffloadPanel.less";

function PacketDownloads({ packets }: { packets: TaskPacket[] }) {
    const [busy, setBusy] = useState<string>();
    async function download(format: string) {
        setBusy(format);
        try {
            if (document.fullscreenElement) await document.exitFullscreen();
            if (format === "CTD") await getCTDFiles();
            else if (format === "KMZ") downloadFile(getKMZFilename(packets), await getKMZ(packets));
            else downloadFile(getCSVFilename(packets), await getCSV(packets), "text/csv");
        } catch {
            error(`Could not download ${format}. Please try again.`);
        } finally {
            setBusy(undefined);
        }
    }

    return (
        <div className="button-row">
            {["KMZ", "CSV", "CTD"].map((format) => (
                <button
                    key={format}
                    aria-label={`Download ${format}`}
                    disabled={!!busy || (format !== "CTD" && !packets.length)}
                    onClick={(event) => {
                        event.stopPropagation();
                        download(format);
                    }}
                >
                    {format}
                    {busy === format && "…"}
                </button>
            ))}
        </div>
    );
}

export function WorkspaceDownloads({
    packets,
    filtered = false,
}: {
    packets: TaskPacket[];
    filtered?: boolean;
}) {
    return (
        <section aria-label="Downloads" className="packet-downloads">
            <PacketDownloads packets={packets} />
            <p>
                KMZ &amp; CSV · {packets.length} included{" "}
                {packets.length === 1 ? "packet" : "packets"}{" "}
                {filtered ? "matching filters" : "for the loaded dates"}
                <br />
                CTD · All available hub profiles
            </p>
        </section>
    );
}

export default function DataOffloadPanel() {
    return (
        <div className="jaia-panel data-offload-panel">
            <div className="jaia-panel-title">Data Offload</div>
            <PacketDownloads packets={taskPackets.getIncludedTaskPackets()} />
            <Accordion className="accordion-container">
                <AccordionSummary className="accordion-summary" expandIcon={<ExpandMoreIcon />}>
                    Progress Queue
                </AccordionSummary>
                <AccordionDetails>
                    <DataOffloadQueue />
                </AccordionDetails>
            </Accordion>
        </div>
    );
}
