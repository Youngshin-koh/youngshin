import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
export default function AquilaMark() {
    return (_jsxs(_Fragment, { children: [_jsx("div", { className: "aquila-watermark", "aria-hidden": "true" }), _jsx("style", { children: `
        /* Generic watermark that sits behind page content */
        .with-watermark { position: relative; }
        .with-watermark > .aquila-watermark {
          position: absolute;
          inset: 0;
          pointer-events: none;
          z-index: 0;
          display: grid;
          place-items: center;
        }
        /* The actual mark */
        .with-watermark > .aquila-watermark::after {
          content: "AQUILA";
          font-weight: 800;
          letter-spacing: 0.18em;
          opacity: 0.05;              /* subtle */
          transform: rotate(-18deg);
          color: #0f172a;             /* slate-900-ish */
          font-size: clamp(48px, 12vw, 160px);
          user-select: none;
          white-space: nowrap;
        }
        /* Ensure page content sits above it */
        .with-watermark > :not(.aquila-watermark) { position: relative; z-index: 1; }
      ` })] }));
}
