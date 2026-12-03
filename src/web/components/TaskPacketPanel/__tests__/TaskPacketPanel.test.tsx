import { render, screen } from "@testing-library/react";

import TaskPacketPanel from "../TaskPacketPanel";
import { TaskPackets } from "../../../data/task_packets/task-packets";
import { MapFeatureTypes } from "../../../types/openlayers-types";
import { TaskPacket } from "@proto/jaiabot/messages/jaia_dccl";

test("Shows the task packet's start and end as month/day/year", () => {
    // Thursday 29 October 2026, local time
    const startMicros = new Date(2026, 9, 29, 10, 21).getTime() * 1_000;
    const endMicros = new Date(2026, 9, 29, 10, 25).getTime() * 1_000;

    const taskPacket = {
        bot_id: 1,
        start_time: startMicros,
        end_time: endMicros,
        dive: { depth_achieved: 14, dive_rate: 1.3, bottom_dive: false },
    } as unknown as TaskPacket;
    const taskPackets = { getTaskPacket: () => taskPacket } as unknown as TaskPackets;

    render(
        <TaskPacketPanel
            taskPackets={taskPackets}
            selectedTaskPacket={{
                botID: 1,
                startTime: startMicros,
                type: MapFeatureTypes.DIVE,
            }}
        />,
    );

    expect(screen.getByText("10:21 10/29/2026")).toBeInTheDocument();
    expect(screen.getByText("10:25 10/29/2026")).toBeInTheDocument();
});

test("Shows the dive's motor temperature and whether it was flagged as motor hot or shallow", () => {
    const startMicros = new Date(2026, 10, 30, 9, 0).getTime() * 1_000;
    const taskPacket = {
        bot_id: 1,
        start_time: startMicros,
        end_time: startMicros + 60_000_000,
        dive: {
            depth_achieved: 0.6,
            dive_rate: 0.2,
            bottom_dive: false,
            motor_temperature_high: true,
            motor_temperature: 117.4,
            shallow_dive: true,
        },
    } as unknown as TaskPacket;
    const taskPackets = { getTaskPacket: () => taskPacket } as unknown as TaskPackets;

    render(
        <TaskPacketPanel
            taskPackets={taskPackets}
            selectedTaskPacket={{ botID: 1, startTime: startMicros, type: MapFeatureTypes.DIVE }}
        />,
    );

    expect(screen.getByText("Motor Temp:").nextSibling).toHaveTextContent("117 °C");
    expect(screen.getByText("Motor Hot:").nextSibling).toHaveTextContent("Yes");
    expect(screen.getByText("Shallow Dive:").nextSibling).toHaveTextContent("Yes");
    expect(screen.getByText("Bottom Dive:").nextSibling).toHaveTextContent("No");
});

test("Shows a dive without a motor temperature reading as not measured", () => {
    const startMicros = new Date(2026, 10, 30, 9, 0).getTime() * 1_000;
    const taskPacket = {
        bot_id: 1,
        start_time: startMicros,
        end_time: startMicros + 60_000_000,
        dive: { depth_achieved: 3, dive_rate: 0.2, bottom_dive: true },
    } as unknown as TaskPacket;
    const taskPackets = { getTaskPacket: () => taskPacket } as unknown as TaskPackets;

    render(
        <TaskPacketPanel
            taskPackets={taskPackets}
            selectedTaskPacket={{ botID: 1, startTime: startMicros, type: MapFeatureTypes.DIVE }}
        />,
    );

    expect(screen.getByText("Motor Temp:").nextSibling).toHaveTextContent("Not measured");
});

test("Shows whether the bot was still under water after its powered ascents", () => {
    const startMicros = new Date(2026, 9, 29, 10, 21).getTime() * 1_000;
    const taskPacket = {
        bot_id: 1,
        start_time: startMicros,
        end_time: startMicros,
        dive: {
            depth_achieved: 6.6,
            dive_rate: 1.3,
            bottom_dive: true,
            still_submerged_after_retries: true,
        },
    } as unknown as TaskPacket;
    const taskPackets = { getTaskPacket: () => taskPacket } as unknown as TaskPackets;

    render(
        <TaskPacketPanel
            taskPackets={taskPackets}
            selectedTaskPacket={{ botID: 1, startTime: startMicros, type: MapFeatureTypes.DIVE }}
        />,
    );

    expect(screen.getByText("Stuck Under Water:").nextSibling).toHaveTextContent("Yes");
});

test("Shows the bottom type when the dive reports one", () => {
    const startMicros = new Date(2026, 11, 2, 16, 9).getTime() * 1_000;
    const taskPacket = {
        bot_id: 2,
        start_time: startMicros,
        end_time: startMicros + 60_000_000,
        dive: { depth_achieved: 6.79, dive_rate: 0.4, bottom_dive: true, bottom_type: "SOFT" },
    } as unknown as TaskPacket;
    const taskPackets = { getTaskPacket: () => taskPacket } as unknown as TaskPackets;

    render(
        <TaskPacketPanel
            taskPackets={taskPackets}
            selectedTaskPacket={{ botID: 2, startTime: startMicros, type: MapFeatureTypes.DIVE }}
        />,
    );

    expect(screen.getByText("Bottom Type:").nextSibling).toHaveTextContent("SOFT");
});

test("Leaves the bottom type out when the dive has none", () => {
    const startMicros = new Date(2026, 11, 2, 16, 8).getTime() * 1_000;
    const taskPacket = {
        bot_id: 2,
        start_time: startMicros,
        end_time: startMicros + 60_000_000,
        dive: { depth_achieved: 4.48, dive_rate: 0.4, bottom_dive: false },
    } as unknown as TaskPacket;
    const taskPackets = { getTaskPacket: () => taskPacket } as unknown as TaskPackets;

    render(
        <TaskPacketPanel
            taskPackets={taskPackets}
            selectedTaskPacket={{ botID: 2, startTime: startMicros, type: MapFeatureTypes.DIVE }}
        />,
    );

    expect(screen.queryByText("Bottom Type:")).not.toBeInTheDocument();
});

test("Leaves out the bottom type that bots before SW-2809 sent on dives that missed the seafloor", () => {
    const startMicros = new Date(2026, 10, 30, 9, 0).getTime() * 1_000;
    const taskPacket = {
        bot_id: 2,
        start_time: startMicros,
        end_time: startMicros + 60_000_000,
        dive: { depth_achieved: 8.3, dive_rate: 0.4, bottom_dive: false, bottom_type: "HARD" },
    } as unknown as TaskPacket;
    const taskPackets = { getTaskPacket: () => taskPacket } as unknown as TaskPackets;

    render(
        <TaskPacketPanel
            taskPackets={taskPackets}
            selectedTaskPacket={{ botID: 2, startTime: startMicros, type: MapFeatureTypes.DIVE }}
        />,
    );

    expect(screen.getByText("Bottom Dive:").nextSibling).toHaveTextContent("No");
    expect(screen.queryByText("Bottom Type:")).not.toBeInTheDocument();
});
