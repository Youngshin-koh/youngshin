import { jsx as _jsx } from "react/jsx-runtime";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { getUserProfile } from "../services/api";
const AuthContext = createContext(undefined);
export function AuthProvider({ children }) {
    const [token, _setToken] = useState(() => localStorage.getItem("token"));
    const [user, setUser] = useState(null);
    const [loading, setLoading] = useState(!!token);
    const setToken = (t) => {
        _setToken(t);
        if (t)
            localStorage.setItem("token", t);
        else
            localStorage.removeItem("token");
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
        }
        catch {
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
                if (!alive)
                    return;
                setUser(me);
            }
            catch {
                if (!alive)
                    return;
                setUser(null);
                setToken(null);
            }
            finally {
                if (alive)
                    setLoading(false);
            }
        })();
        return () => { alive = false; };
    }, [token]);
    const value = useMemo(() => ({ token, user, loading, setToken, logout, refreshProfile }), [token, user, loading]);
    return _jsx(AuthContext.Provider, { value: value, children: children });
}
export function useAuth() {
    const ctx = useContext(AuthContext);
    if (!ctx)
        throw new Error("useAuth must be used within AuthProvider");
    return ctx;
}
