import { jsx as _jsx, Fragment as _Fragment } from "react/jsx-runtime";
import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "../hooks/useAuth";
export default function ProtectedRoute({ children }) {
    const { user } = useAuth();
    const loc = useLocation();
    if (user === undefined) {
        // still loading
        return _jsx("div", { style: { padding: 24 }, children: "Loading\u2026" });
    }
    if (user === null || !user.email) {
        return _jsx(Navigate, { to: "/login", replace: true, state: { from: loc } });
    }
    return _jsx(_Fragment, { children: children });
}
