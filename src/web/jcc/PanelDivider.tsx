import { RefObject, useEffect, useRef, useState } from "react";
import useMediaQuery from "@mui/material/useMediaQuery";
import { mdiChevronRight } from "@mdi/js";
import Icon from "@mdi/react";

interface Props {
    panel: RefObject<HTMLElement>;
    onMinimize: () => void;
}

export default function PanelDivider({ panel, onMinimize }: Props) {
    const stacked = useMediaQuery("(max-width: 740px)");
    const [size, setSize] = useState(0);
    const drag = useRef({ start: 0, size: 0 });
    useEffect(() => {
        const element = panel.current;
        const observer = new ResizeObserver(() => {
            const { width, height } = element.getBoundingClientRect();
            setSize(Math.round(stacked ? height : width));
        });
        observer.observe(element);
        return () => observer.disconnect();
    }, [stacked]);

    function minSize() {
        return parseFloat(getComputedStyle(panel.current).getPropertyValue("--panel-min")) || 0;
    }

    function resize(value?: number) {
        const style = panel.current.parentElement.style;
        const property = stacked ? "--sheet-size" : "--panel-size";
        if (value === undefined) style.removeProperty(property);
        else style.setProperty(property, `${Math.max(minSize(), value)}px`);
    }

    return (
        <div className="panel-handle">
            <button aria-label="Minimize" title="Minimize panel" onClick={onMinimize}>
                <Icon path={mdiChevronRight} size={1} rotate={stacked ? 90 : 0} />
            </button>
            <div
                className="panel-divider"
                role="separator"
                tabIndex={0}
                aria-label="Resize workspace panel"
                title="Drag to resize. Double-click to reset."
                aria-orientation={stacked ? "horizontal" : "vertical"}
                aria-valuenow={size}
                aria-valuemax={stacked ? window.innerHeight : window.innerWidth}
                aria-valuetext={`${size} pixels`}
                onDoubleClick={() => resize()}
                onPointerDown={(event) => {
                    event.preventDefault();
                    event.currentTarget.focus();
                    const bounds = panel.current.getBoundingClientRect();
                    drag.current = {
                        start: stacked ? event.clientY : event.clientX,
                        size: stacked ? bounds.height : bounds.width,
                    };
                    event.currentTarget.setPointerCapture(event.pointerId);
                }}
                onPointerMove={(event) => {
                    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
                    const delta = drag.current.start - (stacked ? event.clientY : event.clientX);
                    resize(drag.current.size + delta);
                }}
                onKeyDown={(event) => {
                    if (event.key === "Home") onMinimize();
                    else if (event.key === "Enter") resize();
                    else if (event.key === (stacked ? "ArrowUp" : "ArrowLeft")) resize(size + 32);
                    else if (event.key === (stacked ? "ArrowDown" : "ArrowRight"))
                        resize(size - 32);
                    else return;
                    event.preventDefault();
                }}
            />
        </div>
    );
}
