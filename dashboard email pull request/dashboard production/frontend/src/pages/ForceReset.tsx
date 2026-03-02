import React, { useState } from "react";
import { changePassword } from "../services/api";

export default function ForceReset() {
  const [pw1, setPw1] = useState("");
  const [pw2, setPw2] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const token = localStorage.getItem("token") || "";

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (!pw1 || pw1 !== pw2) {
      setMsg("Passwords must match.");
      return;
    }
    try {
      await changePassword(token, pw1);
      // clear the flag and return to app
      localStorage.removeItem("mustReset");
      window.location.href = "/";
    } catch (err: any) {
      setMsg(err?.response?.data?.detail || "Failed to update password.");
    }
  }

  return (
    <div style={{ maxWidth: 420, margin: "72px auto", fontFamily: "sans-serif" }}>
      <h2>Set a new password</h2>
      <p>You’re required to set a new password before continuing.</p>
      <form onSubmit={onSubmit}>
        <div style={{ marginBottom: 12 }}>
          <label>New password</label>
          <input
            type="password"
            value={pw1}
            onChange={(e) => setPw1(e.target.value)}
            style={{ width: "100%", padding: 8 }}
            required
            minLength={8}
          />
        </div>
        <div style={{ marginBottom: 12 }}>
          <label>Confirm new password</label>
          <input
            type="password"
            value={pw2}
            onChange={(e) => setPw2(e.target.value)}
            style={{ width: "100%", padding: 8 }}
            required
            minLength={8}
          />
        </div>
        {msg && <div style={{ color: "crimson", marginBottom: 12 }}>{msg}</div>}
        <button type="submit" style={{ padding: "8px 16px" }}>Update Password</button>
      </form>
    </div>
  );
}
