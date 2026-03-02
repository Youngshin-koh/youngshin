import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { Routes, Route, Navigate } from "react-router-dom";
import Header from "./components/Header";
import Sidebar from "./components/Sidebar";
import ProtectedRoute from "./components/ProtectedRoute";
import Overview from "./components/Overview";
import RespondIssues from "./components/RespondIssues";
import RollforwardIssues from "./components/RollforwardIssues";
import EntitySummary from "./components/EntitySummary";
import ZoneTeam from "./components/ZoneTeam";
import AdminControlPanel from "./components/AdminControlPanel";
import LoginForm from "./components/LoginForm";
import ForceReset from "./pages/ForceReset";
import InactivityProvider from "./context/InactivityProvider";
import "./styles/layout.css";
function DashboardLayout() {
    return (_jsxs("div", { className: "app-shell", children: [_jsx("div", { className: "app-header", children: _jsx(Header, {}) }), _jsxs("div", { className: "app-main", children: [_jsx(Sidebar, {}), _jsx("div", { className: "app-content", children: _jsxs(Routes, { children: [_jsx(Route, { path: "/overview", element: _jsx(Overview, {}) }), _jsx(Route, { path: "/respond-issues", element: _jsx(RespondIssues, {}) }), _jsx(Route, { path: "/zone-team", element: _jsx(ZoneTeam, {}) }), _jsx(Route, { path: "/rollforward", element: _jsx(RollforwardIssues, {}) }), _jsx(Route, { path: "/entity-summary", element: _jsx(EntitySummary, {}) }), _jsx(Route, { path: "/admin", element: _jsx(AdminControlPanel, {}) }), _jsx(Route, { path: "/", element: _jsx(Navigate, { to: "/overview", replace: true }) })] }) })] })] }));
}
export default function App() {
    return (_jsx(InactivityProvider, { timeoutMs: 30 * 60 * 1000, children: _jsxs(Routes, { children: [_jsx(Route, { path: "/login", element: _jsx(LoginForm, {}) }), _jsx(Route, { path: "/force-reset", element: _jsx(ForceReset, {}) }), _jsx(Route, { path: "/*", element: _jsx(ProtectedRoute, { children: _jsx(DashboardLayout, {}) }) })] }) }));
}
