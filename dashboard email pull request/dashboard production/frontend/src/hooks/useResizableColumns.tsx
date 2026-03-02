import React, { JSX, useEffect, useState } from "react";

type WidthMap = Record<string, number>;

type HookReturn = {
  thProps: (key: string) => React.ThHTMLAttributes<HTMLTableHeaderCellElement>;
  Resizer: (props: { colKey: string }) => JSX.Element;
};

/**
 * Simple column-resize hook for plain HTML tables.
 * Usage:
 *   const { thProps, Resizer } = useResizableColumns(["A","B"], { A: 200 });
 *   <th {...thProps("A")}>A<Resizer colKey="A" /></th>
 */
export function useResizableColumns(
  _keys: string[],
  initial: WidthMap = {}
): HookReturn {
  const [widths, setWidths] = useState<WidthMap>(() => ({ ...initial }));
  const [active, setActive] = useState<{
    key: string;
    startX: number;
    startW: number;
  } | null>(null);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!active) return;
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

  const startResize = (key: string, startX: number) => {
    const startW = widths[key] ?? 160;
    setActive({ key, startX, startW });
  };

  const thProps = (key: string): React.ThHTMLAttributes<HTMLTableHeaderCellElement> => ({
    style: { width: (widths[key] ?? 160) + "px" },
  });

  const Resizer = ({ colKey }: { colKey: string }) => (
    <span
      className="col-resizer"
      onMouseDown={(e) => startResize(colKey, e.clientX)}
      title="Drag to resize"
    />
  );

  return { thProps, Resizer };
}
