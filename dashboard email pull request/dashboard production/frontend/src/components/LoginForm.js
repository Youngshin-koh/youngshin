import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
// frontend/src/components/LoginForm.tsx
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { login, getUserProfile } from "../services/api";
import "./LoginForm.css";
export default function LoginForm() {
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [showPassword, setShowPassword] = useState(false);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);
    const [forgotMode, setForgotMode] = useState(false);
    const [resetSent, setResetSent] = useState(false);
    const navigate = useNavigate();
    const onSubmit = async (e) => {
        var _a, _b;
        e.preventDefault();
        setError(null);
        setLoading(true);
        try {
            // 1) Login (server sets cookies: access_token + user_email)
            const res = await login(email, password);
            // 2) Maintain backward compat for anything checking "token"
            //    (We don't actually use it for auth anymore.)
            try {
                localStorage.setItem("token", (res === null || res === void 0 ? void 0 : res.access_token) || "cookie");
            }
            catch { }
            // 3) Immediately fetch /auth/me so the UI state reflects the real user
            const me = await getUserProfile();
            // 4) Persist a lightweight user cache for components that read from localStorage
            try {
                localStorage.setItem("user_email", me.email || email);
                localStorage.setItem("user_name", me.name || me.email || email);
                localStorage.setItem("user_role", me.role || "");
                // Clear any stale "mustReset" flag; ForceReset page will set it again if needed
                localStorage.removeItem("mustReset");
            }
            catch { }
            // 5) If the backend signals a forced reset, route there
            if (me === null || me === void 0 ? void 0 : me.force_reset) {
                try {
                    localStorage.setItem("mustReset", "1");
                }
                catch { }
                navigate("/force-reset", { replace: true });
                return;
            }
            // 6) Done → go to the app
            navigate("/overview", { replace: true });
        }
        catch (err) {
            setError(((_b = (_a = err === null || err === void 0 ? void 0 : err.response) === null || _a === void 0 ? void 0 : _a.data) === null || _b === void 0 ? void 0 : _b.detail) || (err === null || err === void 0 ? void 0 : err.message) || "Login failed");
        }
        finally {
            setLoading(false);
        }
    };
    const onForgotSubmit = async (e) => {
        e.preventDefault();
        setError(null);
        setResetSent(false);
        // Simulate API call for now
        setTimeout(() => setResetSent(true), 800);
    };
    return (_jsx("div", { className: "login-page", children: _jsxs("div", { className: "login-card", children: [_jsx("img", { src: "/company_logo.png", alt: "Hunter Douglas", className: "company-logo" }), _jsx("h1", { className: "brand-title", children: "Hunter Douglas" }), _jsx("p", { className: "brand-subtitle", children: "EMEA Finance Dashboard" }), !forgotMode && (_jsxs("form", { onSubmit: onSubmit, className: "login-form", children: [_jsx("label", { children: "Email" }), _jsx("input", { type: "email", placeholder: "name@hde.nl", value: email, onChange: (e) => setEmail(e.target.value), autoComplete: "username", required: true }), _jsx("label", { children: "Password" }), _jsxs("div", { className: "password-wrap", children: [_jsx("input", { type: showPassword ? "text" : "password", placeholder: "\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022", value: password, onChange: (e) => setPassword(e.target.value), autoComplete: "current-password", required: true }), _jsx("span", { className: "eye-icon", onClick: () => setShowPassword((s) => !s), role: "button", "aria-label": showPassword ? "Hide password" : "Show password", children: showPassword ? (_jsx("svg", { xmlns: "http://www.w3.org/2000/svg", width: "18", height: "18", fill: "none", stroke: "currentColor", strokeWidth: "2", viewBox: "0 0 24 24", children: _jsx("path", { d: "M17.94 17.94A10.94 10.94 0 0112 20c-5.523 0-10-4.477-10-10a9.959 9.959 0 012.06-6.06m3.48-1.94A9.956 9.956 0 0112 4c5.523 0 10 4.477 10 10a9.959 9.959 0 01-2.06 6.06M1 1l22 22" }) })) : (_jsxs("svg", { xmlns: "http://www.w3.org/2000/svg", width: "18", height: "18", fill: "none", stroke: "currentColor", strokeWidth: "2", viewBox: "0 0 24 24", children: [_jsx("path", { d: "M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" }), _jsx("circle", { cx: "12", cy: "12", r: "3" })] })) })] }), error && _jsx("div", { className: "error", children: error }), _jsx("button", { className: "primary", type: "submit", disabled: loading, children: loading ? "Logging in…" : "Login" }), _jsx("button", { type: "button", className: "secondary", onClick: () => setForgotMode(true), children: "Forgot password?" }), _jsx("p", { className: "login-note", children: "Trouble logging in, contact the Zone Controlling Team." })] })), forgotMode && (_jsxs("form", { onSubmit: onForgotSubmit, className: "login-form", children: [_jsx("label", { children: "Email" }), _jsx("input", { type: "email", placeholder: "Enter your account email", value: email, onChange: (e) => setEmail(e.target.value), required: true }), resetSent && (_jsx("p", { className: "success", children: "If an account exists, a reset link has been sent." })), _jsx("button", { className: "primary", type: "submit", disabled: loading, children: loading ? "Sending…" : "Send Reset Link" }), _jsx("button", { type: "button", className: "secondary", onClick: () => setForgotMode(false), children: "Back to login" })] }))] }) }));
}
