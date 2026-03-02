import React from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "../hooks/useAuth";

export default function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const loc = useLocation();

  if (user === undefined) {
    // still loading
    return <div style={{ padding: 24 }}>Loading…</div>;
  }
  if (user === null || !user.email) {
    return <Navigate to="/login" replace state={{ from: loc }} />;
  }
  return <>{children}</>;
}
