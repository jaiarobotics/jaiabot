import { RefObject, useEffect, useState } from "react";
import useMediaQuery from "@mui/material/useMediaQuery";

export default function PanelDivider({ panel }: { panel: RefObject<HTMLElement> }) {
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
            aria-orientation={stacked ? "horizontal" : "vertical"}
            aria-valuenow={size}
            aria-valuemax={stacked ? window.innerHeight : window.innerWidth}
            aria-valuetext={`${size} pixels`}
            onDoubleClick={() => resize()}
            onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
            onPointerMove={(event) => {
                if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
                const bounds = panel.current.getBoundingClientRect();
                resize(stacked ? bounds.bottom - event.clientY : bounds.right - event.clientX);
            }}
            onKeyDown={(event) => {
                if (event.key === "Enter") resize();
                else if (event.key === (stacked ? "ArrowUp" : "ArrowLeft")) resize(size + 32);
                else if (event.key === (stacked ? "ArrowDown" : "ArrowRight")) resize(size - 32);
                else return;
                event.preventDefault();
            }}
        />
    );
}
