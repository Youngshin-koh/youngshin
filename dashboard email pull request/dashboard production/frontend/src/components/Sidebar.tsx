import React, { useEffect, useState } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import FilterPanel from "../context/FilterPanel"; // adjust path if needed
import { getUserProfile } from "../services/api";
import "./Sidebar.css";

type UserInfo = {
  name: string;
  email: string;
  role: string;
};

// Minimal error boundary to prevent full-app crash if FilterPanel throws
class FiltersErrorBoundary extends React.Component<{children: React.ReactNode}, {hasError: boolean}> {
  constructor(props: any) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(err: any) {
    // keep it quiet in UI; useful detail in console for debugging
    console.error("FilterPanel crashed:", err);
  }
  render() {
    if (this.state.hasError) {
      return <div className="empty" style={{ padding: 8 }}>Filters unavailable</div>;
    }
    return this.props.children as React.ReactElement;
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
  const [user, setUser] = useState<UserInfo>({ name: "", email: "", role: "" });
  const navigate = useNavigate();

  useEffect(() => {
    const token = localStorage.getItem("token");
    if (token) {
      getUserProfile(token)
        .then((data) => {
          const fallbackFromEmail =
            data?.email && typeof data.email === "string"
              ? data.email.split("@")[0]
              : "";
          setUser({
            name: (data?.name && String(data.name).trim()) || fallbackFromEmail,
            email: data?.email || "",
            role: data?.role || "",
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

  return (
    <div className="sidebar">
      {/* Navigation */}
      <div className="sidebar-section">
        <div className="sidebar-title">Navigation</div>
        <nav className="sidebar-nav">
          {navItems.map((item) => {
            // Show Admin link only to admins (UI visibility only)
            if (item.to === "/admin" && ((user.role || "").toLowerCase() !== "admin")) {
              return null;
            }
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  "nav-link" + (isActive ? " active" : "")
                }
              >
                <span className="icon">{item.icon}</span>
                <span className="label">{item.label}</span>
              </NavLink>
            );
          })}
        </nav>
      </div>

      {/* Filters */}
      <div className="sidebar-section filters">
        <div className="sidebar-title">Filters</div>
        <FiltersErrorBoundary>
          <FilterPanel />
        </FiltersErrorBoundary>
      </div>

      {/* User Info */}
      <div className="sidebar-footer">
        <div className="user-info">
          <div className="user-name">{user.name || "—"}</div>
          <div className="user-email">{user.email || "—"}</div>
          <div className="user-role">{user.role || "—"}</div>
          <button className="logout-btn" onClick={handleLogout}>
            Logout
          </button>
        </div>
      </div>
    </div>
  );
}
