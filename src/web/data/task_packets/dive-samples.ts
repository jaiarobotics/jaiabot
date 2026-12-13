import { TaskPacket } from "@proto/jaiabot/messages/jaia_dccl";

function mean(values: number[]) {
    const valid = values.filter(Number.isFinite);
    return valid.length ? valid.reduce((sum, value) => sum + value, 0) / valid.length : undefined;
}

export function diveSamples(packets: TaskPacket[]) {
    return packets
        .filter((p) => p.dive && Number.isFinite(Number(p.start_time)))
        .map((packet) => {
            const readings = packet.dive.measurement ?? [];
            return {
                packet,
                time: Number(packet.start_time),
                depth: packet.dive.depth_achieved,
                temperature: mean(readings.map((m) => m.mean_temperature)),
                salinity: mean(readings.map((m) => m.mean_salinity)),
            };
        })
        .sort((a, b) => a.time - b.time);
}
