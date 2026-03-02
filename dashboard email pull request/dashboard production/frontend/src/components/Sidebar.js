import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import React, { useEffect, useState } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import FilterPanel from "../context/FilterPanel"; // adjust path if needed
import { getUserProfile } from "../services/api";
import "./Sidebar.css";
// Minimal error boundary to prevent full-app crash if FilterPanel throws
class FiltersErrorBoundary extends React.Component {
    constructor(props) {
        super(props);
        this.state = { hasError: false };
    }
    static getDerivedStateFromError() {
        return { hasError: true };
    }
    componentDidCatch(err) {
        // keep it quiet in UI; useful detail in console for debugging
        console.error("FilterPanel crashed:", err);
    }
    render() {
        if (this.state.hasError) {
            return _jsx("div", { className: "empty", style: { padding: 8 }, children: "Filters unavailable" });
        }
        return this.props.children;
    }
}
const navItems = [
    { to: "/overview", label: "Overview", icon: "🏠" },
    { to: "/respond-issues", label: "Respond to Issues", icon: "🛠" },
    { to: "/zone-team", label: "Zone Controlling Team", icon: "✅" },
    { to: "/rollforward", label: "Rollforward Issues", icon: "🧾" },
    { to: "/entity-summary", label: "Entity Summary", icon: "🏢" },
    { to: "/admin", label: "Admin Control Panel", icon: "⚙️" },
];
export default function Sidebar() {
    const [user, setUser] = useState({ name: "", email: "", role: "" });
    const navigate = useNavigate();
    useEffect(() => {
        const token = localStorage.getItem("token");
        if (token) {
            getUserProfile(token)
                .then((data) => {
                const fallbackFromEmail = (data === null || data === void 0 ? void 0 : data.email) && typeof data.email === "string"
                    ? data.email.split("@")[0]
                    : "";
                setUser({
                    name: ((data === null || data === void 0 ? void 0 : data.name) && String(data.name).trim()) || fallbackFromEmail,
                    email: (data === null || data === void 0 ? void 0 : data.email) || "",
                    role: (data === null || data === void 0 ? void 0 : data.role) || "",
                });
            })
                .catch(() => {
                setUser({ name: "", email: "", role: "" });
            });
        }
    }, []);
    const handleLogout = () => {
        localStorage.clear();
        navigate("/login");
    };
    return (_jsxs("div", { className: "sidebar", children: [_jsxs("div", { className: "sidebar-section", children: [_jsx("div", { className: "sidebar-title", children: "Navigation" }), _jsx("nav", { className: "sidebar-nav", children: navItems.map((item) => {
                            // Show Admin link only to admins (UI visibility only)
                            if (item.to === "/admin" && ((user.role || "").toLowerCase() !== "admin")) {
                                return null;
                            }
                            return (_jsxs(NavLink, { to: item.to, className: ({ isActive }) => "nav-link" + (isActive ? " active" : ""), children: [_jsx("span", { className: "icon", children: item.icon }), _jsx("span", { className: "label", children: item.label })] }, item.to));
                        }) })] }), _jsxs("div", { className: "sidebar-section filters", children: [_jsx("div", { className: "sidebar-title", children: "Filters" }), _jsx(FiltersErrorBoundary, { children: _jsx(FilterPanel, {}) })] }), _jsx("div", { className: "sidebar-footer", children: _jsxs("div", { className: "user-info", children: [_jsx("div", { className: "user-name", children: user.name || "—" }), _jsx("div", { className: "user-email", children: user.email || "—" }), _jsx("div", { className: "user-role", children: user.role || "—" }), _jsx("button", { className: "logout-btn", onClick: handleLogout, children: "Logout" })] }) })] }));
}
