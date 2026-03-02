import { jsx as _jsx } from "react/jsx-runtime";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { getUserProfile, login as apiLogin, logout as apiLogout } from "../services/api";
const Ctx = createContext(null);
export function AuthProvider({ children }) {
    const [user, setUser] = useState(undefined);
    const refresh = async () => {
        try {
            const me = await getUserProfile();
            setUser(me !== null && me !== void 0 ? me : null);
        }
        catch {
            setUser(null);
        }
    };
    useEffect(() => {
        refresh();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    const login = async (email, password) => {
        await apiLogin(email, password); // sets cookies
        await refresh();
    };
    const logout = async () => {
        await apiLogout(); // clears cookies server-side
        setUser(null);
    };
    const value = useMemo(() => ({ user, login, logout, refresh }), [user]);
    return _jsx(Ctx.Provider, { value: value, children: children });
}
export function useAuth() {
    const v = useContext(Ctx);
    if (!v)
        throw new Error("useAuth must be used within <AuthProvider>");
    return v;
}
