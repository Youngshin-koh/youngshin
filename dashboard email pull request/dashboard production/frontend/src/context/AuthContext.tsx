import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import { getUserProfile, type UserProfile } from "../services/api";

type AuthState = {
  token: string | null;
  user: UserProfile | null;
  loading: boolean;
  setToken: (t: string | null) => void;
  logout: () => void;
  refreshProfile: () => Promise<void>;
};

const AuthContext = createContext<AuthState | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [token, _setToken] = useState<string | null>(() => localStorage.getItem("token"));
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState<boolean>(!!token);

  const setToken = (t: string | null) => {
    _setToken(t);
    if (t) localStorage.setItem("token", t);
    else localStorage.removeItem("token");
  };

  const logout = () => {
    setToken(null);
    setUser(null);
  };

  const refreshProfile = async () => {
    if (!token) {
      setUser(null);
      return;
    }
    try {
      const me = await getUserProfile(token);
      setUser(me);
    } catch {
      setUser(null);
      setToken(null);
    }
  };

  useEffect(() => {
    let alive = true;
    (async () => {
      if (!token) {
        setLoading(false);
        return;
      }
      try {
        const me = await getUserProfile(token);
        if (!alive) return;
        setUser(me);
      } catch {
        if (!alive) return;
        setUser(null);
        setToken(null);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [token]);

  const value = useMemo(
    () => ({ token, user, loading, setToken, logout, refreshProfile }),
    [token, user, loading]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
