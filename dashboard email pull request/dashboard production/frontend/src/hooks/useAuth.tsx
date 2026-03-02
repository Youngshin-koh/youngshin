import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import { getUserProfile, login as apiLogin, logout as apiLogout, UserProfile } from "../services/api";

type AuthCtx = {
  user: UserProfile | null | undefined; // undefined = loading, null = not logged in
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
};

const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null | undefined>(undefined);

  const refresh = async () => {
    try {
      const me = await getUserProfile();
      setUser(me ?? null);
    } catch {
      setUser(null);
    }
  };

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const login = async (email: string, password: string) => {
    await apiLogin(email, password); // sets cookies
    await refresh();
  };

  const logout = async () => {
    await apiLogout(); // clears cookies server-side
    setUser(null);
  };

  const value = useMemo(() => ({ user, login, logout, refresh }), [user]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth must be used within <AuthProvider>");
  return v;
}
