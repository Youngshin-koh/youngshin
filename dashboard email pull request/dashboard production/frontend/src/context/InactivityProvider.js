import { Fragment as _Fragment, jsx as _jsx } from "react/jsx-runtime";
// frontend/src/context/InactivityProvider.tsx
import { useEffect, useRef } from "react";
import { logout } from "../services/api";
const channelName = "hd-dashboard-idle";
const bc = typeof window !== "undefined" && "BroadcastChannel" in window
    ? new BroadcastChannel(channelName)
    : null;
export default function InactivityProvider({ timeoutMs = 30 * 60 * 1000, children }) {
    const timer = useRef(null);
    const lastActivity = useRef(Date.now());
    const clear = () => {
        if (timer.current !== null) {
            window.clearTimeout(timer.current);
            timer.current = null;
        }
    };
    const schedule = () => {
        clear();
        timer.current = window.setTimeout(handleTimeout, timeoutMs);
    };
    const pingOthers = () => {
        try {
            if (bc)
                bc.postMessage({ type: "activity", ts: Date.now() });
            else
                localStorage.setItem("idle-ping", String(Date.now()));
        }
        catch { }
    };
    const markActivity = () => {
        lastActivity.current = Date.now();
        schedule();
        pingOthers();
    };
    const handleTimeout = async () => {
        if (Date.now() - lastActivity.current < timeoutMs - 1000) {
            schedule();
            return;
        }
        try {
            await logout();
        }
        catch { }
        try {
            localStorage.removeItem("auth");
        }
        catch { }
        try {
            if (bc)
                bc.postMessage({ type: "logout" });
            else
                localStorage.setItem("idle-logout", String(Date.now()));
        }
        catch { }
        window.location.replace("/login");
    };
    useEffect(() => {
        const onStorage = (e) => {
            if (e.key === "idle-logout")
                handleTimeout();
            if (e.key === "idle-ping")
                schedule();
        };
        // BroadcastChannel: prefer onmessage for TS DOM typings
        const onBcMessage = (ev) => {
            const data = (ev && ev.data) || {};
            if (data.type === "logout")
                handleTimeout();
            if (data.type === "activity")
                schedule();
        };
        const events = ["mousemove", "keydown", "click", "scroll", "visibilitychange"];
        events.forEach((ev) => window.addEventListener(ev, markActivity, { passive: true }));
        window.addEventListener("storage", onStorage);
        if (bc)
            bc.onmessage = onBcMessage;
        schedule();
        return () => {
            clear();
            events.forEach((ev) => window.removeEventListener(ev, markActivity));
            window.removeEventListener("storage", onStorage);
            if (bc)
                bc.onmessage = null;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [timeoutMs]);
    return _jsx(_Fragment, { children: children });
}
