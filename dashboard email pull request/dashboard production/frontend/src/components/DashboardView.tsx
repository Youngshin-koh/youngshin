import React from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import Sidebar from './Sidebar'
import Overview from './Overview'
import RespondIssues from './RespondIssues'
import ZoneTeam from './ZoneTeam'
import RollforwardIssues from './RollforwardIssues'
import EntitySummary from './EntitySummary'
import AdminControlPanel from './AdminControlPanel'

export default function DashboardView() {
  return (
    <div className="flex h-full">
      {/* left nav */}
      <Sidebar />

      {/* main content */}
      <main className="flex-1 p-6 overflow-auto">
        <Routes>
          {/* default → overview */}
          <Route path="/" element={<Navigate to="overview" replace />} />

          <Route path="overview" element={<Overview />} />
          <Route path="respond" element={<RespondIssues />} />
          <Route path="zone" element={<ZoneTeam />} />
          <Route path="rollforward" element={<RollforwardIssues />} />
          <Route path="entity" element={<EntitySummary />} />
          <Route path="admin" element={<AdminControlPanel />} />
        </Routes>
      </main>
    </div>
  )
}
