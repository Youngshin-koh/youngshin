// frontend/src/components/LoginForm.tsx
import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { login, getUserProfile } from "../services/api";
import "./LoginForm.css";

export default function LoginForm() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forgotMode, setForgotMode] = useState(false);
  const [resetSent, setResetSent] = useState(false);

  const navigate = useNavigate();

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      // 1) Login (server sets cookies: access_token + user_email)
      const res = await login(email, password);

      // 2) Maintain backward compat for anything checking "token"
      //    (We don't actually use it for auth anymore.)
      try {
        localStorage.setItem("token", res?.access_token || "cookie");
      } catch {}

      // 3) Immediately fetch /auth/me so the UI state reflects the real user
      const me = await getUserProfile();

      // 4) Persist a lightweight user cache for components that read from localStorage
      try {
        localStorage.setItem("user_email", me.email || email);
        localStorage.setItem("user_name", me.name || me.email || email);
        localStorage.setItem("user_role", me.role || "");
        // Clear any stale "mustReset" flag; ForceReset page will set it again if needed
        localStorage.removeItem("mustReset");
      } catch {}

      // 5) If the backend signals a forced reset, route there
      if (me?.force_reset) {
        try { localStorage.setItem("mustReset", "1"); } catch {}
        navigate("/force-reset", { replace: true });
        return;
      }

      // 6) Done → go to the app
      navigate("/overview", { replace: true });
    } catch (err: any) {
      setError(err?.response?.data?.detail || err?.message || "Login failed");
    } finally {
      setLoading(false);
    }
  };

  const onForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setResetSent(false);
    // Simulate API call for now
    setTimeout(() => setResetSent(true), 800);
  };

  return (
    <div className="login-page">
      <div className="login-card">
        <img src="/company_logo.png" alt="Hunter Douglas" className="company-logo" />
        <h1 className="brand-title">Hunter Douglas</h1>
        <p className="brand-subtitle">EMEA Finance Dashboard</p>

        {!forgotMode && (
          <form onSubmit={onSubmit} className="login-form">
            <label>Email</label>
            <input
              type="email"
              placeholder="name@hde.nl"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="username"
              required
            />

            <label>Password</label>
            <div className="password-wrap">
              <input
                type={showPassword ? "text" : "password"}
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                required
              />
              <span
                className="eye-icon"
                onClick={() => setShowPassword((s) => !s)}
                role="button"
                aria-label={showPassword ? "Hide password" : "Show password"}
              >
                {showPassword ? (
                  <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                    <path d="M17.94 17.94A10.94 10.94 0 0112 20c-5.523 0-10-4.477-10-10a9.959 9.959 0 012.06-6.06m3.48-1.94A9.956 9.956 0 0112 4c5.523 0 10 4.477 10 10a9.959 9.959 0 01-2.06 6.06M1 1l22 22"/>
                  </svg>
                ) : (
                  <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
                    <circle cx="12" cy="12" r="3"/>
                  </svg>
                )}
              </span>
            </div>

            {error && <div className="error">{error}</div>}

            <button className="primary" type="submit" disabled={loading}>
              {loading ? "Logging in…" : "Login"}
            </button>

            <button
              type="button"
              className="secondary"
              onClick={() => setForgotMode(true)}
            >
              Forgot password?
            </button>

            <p className="login-note">
              Trouble logging in, contact the Zone Controlling Team.
            </p>
          </form>
        )}

        {forgotMode && (
          <form onSubmit={onForgotSubmit} className="login-form">
            <label>Email</label>
            <input
              type="email"
              placeholder="Enter your account email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />

            {resetSent && (
              <p className="success">If an account exists, a reset link has been sent.</p>
            )}

            <button className="primary" type="submit" disabled={loading}>
              {loading ? "Sending…" : "Send Reset Link"}
            </button>

            <button
              type="button"
              className="secondary"
              onClick={() => setForgotMode(false)}
            >
              Back to login
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
