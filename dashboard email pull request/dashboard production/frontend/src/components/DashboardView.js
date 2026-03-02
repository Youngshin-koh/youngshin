import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { Routes, Route, Navigate } from 'react-router-dom';
import Sidebar from './Sidebar';
import Overview from './Overview';
import RespondIssues from './RespondIssues';
import ZoneTeam from './ZoneTeam';
import RollforwardIssues from './RollforwardIssues';
import EntitySummary from './EntitySummary';
import AdminControlPanel from './AdminControlPanel';
export default function DashboardView() {
    return (_jsxs("div", { className: "flex h-full", children: [_jsx(Sidebar, {}), _jsx("main", { className: "flex-1 p-6 overflow-auto", children: _jsxs(Routes, { children: [_jsx(Route, { path: "/", element: _jsx(Navigate, { to: "overview", replace: true }) }), _jsx(Route, { path: "overview", element: _jsx(Overview, {}) }), _jsx(Route, { path: "respond", element: _jsx(RespondIssues, {}) }), _jsx(Route, { path: "zone", element: _jsx(ZoneTeam, {}) }), _jsx(Route, { path: "rollforward", element: _jsx(RollforwardIssues, {}) }), _jsx(Route, { path: "entity", element: _jsx(EntitySummary, {}) }), _jsx(Route, { path: "admin", element: _jsx(AdminControlPanel, {}) })] }) })] }));
}
