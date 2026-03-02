// frontend/src/App.tsx
import React from "react";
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
  return (
    <div className="app-shell">
      <div className="app-header">
        <Header />
      </div>
      <div className="app-main">
        <Sidebar />
        <div className="app-content">
          <Routes>
            <Route path="/overview" element={<Overview />} />
            <Route path="/respond-issues" element={<RespondIssues />} />
            <Route path="/zone-team" element={<ZoneTeam />} />
            <Route path="/rollforward" element={<RollforwardIssues />} />
            <Route path="/entity-summary" element={<EntitySummary />} />
            <Route path="/admin" element={<AdminControlPanel />} />
            <Route path="/" element={<Navigate to="/overview" replace />} />
          </Routes>
        </div>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <InactivityProvider timeoutMs={30 * 60 * 1000}>
      <Routes>
        {/* Public */}
        <Route path="/login" element={<LoginForm />} />
        <Route path="/force-reset" element={<ForceReset />} />
        {/* Protected */}
        <Route
          path="/*"
          element={
            <ProtectedRoute>
              <DashboardLayout />
            </ProtectedRoute>
          }
        />
      </Routes>
    </InactivityProvider>
  );
}
