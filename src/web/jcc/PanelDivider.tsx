import { RefObject, useEffect, useState } from "react";
import useMediaQuery from "@mui/material/useMediaQuery";

export default function PanelDivider({
    panel,
    minimize,
}: {
    panel: RefObject<HTMLElement>;
    minimize: () => void;
}) {
    const stacked = useMediaQuery("(max-width: 740px)");
    const [size, setSize] = useState(0);
    useEffect(() => {
        const element = panel.current;
        const observer = new ResizeObserver(() => {
            const { width, height } = element.getBoundingClientRect();
            setSize(Math.round(stacked ? height : width));
        });
        observer.observe(element);
        return () => observer.disconnect();
    }, [stacked]);

    function resizeOrMinimize(value: number) {
        const minimum = parseFloat(getComputedStyle(panel.current).getPropertyValue("--panel-min"));
        if (value <= minimum - 24) minimize();
        else resize(value);
    }

    function resize(value?: number) {
        const style = panel.current.parentElement.style;
        const property = stacked ? "--sheet-size" : "--panel-size";
        if (value === undefined) style.removeProperty(property);
        else style.setProperty(property, `${value}px`);
    }

    return (
        <div
            className="panel-divider"
            role="separator"
            tabIndex={0}
            aria-label="Resize workspace panel"
            title="Drag to resize or minimize. Double-click to reset."
            aria-orientation={stacked ? "horizontal" : "vertical"}
            aria-valuenow={size}
            aria-valuemax={stacked ? window.innerHeight : window.innerWidth}
            aria-valuetext={`${size} pixels`}
            onDoubleClick={() => resize()}
            onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
            onPointerMove={(event) => {
                if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
                const bounds = panel.current.getBoundingClientRect();
                resizeOrMinimize(
                    stacked ? bounds.bottom - event.clientY : bounds.right - event.clientX,
                );
            }}
            onKeyDown={(event) => {
                if (event.key === "Home") minimize();
                else if (event.key === "Enter") resize();
                else if (event.key === (stacked ? "ArrowUp" : "ArrowLeft")) resize(size + 32);
                else if (event.key === (stacked ? "ArrowDown" : "ArrowRight"))
                    resizeOrMinimize(size - 32);
                else return;
                event.preventDefault();
            }}
        />
    );
}
