import { jsx as _jsx } from "react/jsx-runtime";
import { useEffect, useState } from "react";
/**
 * Simple column-resize hook for plain HTML tables.
 * Usage:
 *   const { thProps, Resizer } = useResizableColumns(["A","B"], { A: 200 });
 *   <th {...thProps("A")}>A<Resizer colKey="A" /></th>
 */
export function useResizableColumns(_keys, initial = {}) {
    const [widths, setWidths] = useState(() => ({ ...initial }));
    const [active, setActive] = useState(null);
    useEffect(() => {
        const onMove = (e) => {
            if (!active)
                return;
            const dx = e.clientX - active.startX;
            const w = Math.max(80, active.startW + dx); // min width 80px
            setWidths((prev) => ({ ...prev, [active.key]: w }));
        };
        const onUp = () => setActive(null);
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
        return () => {
            window.removeEventListener("mousemove", onMove);
            window.removeEventListener("mouseup", onUp);
        };
    }, [active]);
    const startResize = (key, startX) => {
        var _a;
        const startW = (_a = widths[key]) !== null && _a !== void 0 ? _a : 160;
        setActive({ key, startX, startW });
    };
    const thProps = (key) => {
        var _a;
        return ({
            style: { width: ((_a = widths[key]) !== null && _a !== void 0 ? _a : 160) + "px" },
        });
    };
    const Resizer = ({ colKey }) => (_jsx("span", { className: "col-resizer", onMouseDown: (e) => startResize(colKey, e.clientX), title: "Drag to resize" }));
    return { thProps, Resizer };
}
