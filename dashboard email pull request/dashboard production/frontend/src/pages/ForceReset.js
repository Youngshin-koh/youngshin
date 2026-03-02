import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useState } from "react";
import { changePassword } from "../services/api";
export default function ForceReset() {
    const [pw1, setPw1] = useState("");
    const [pw2, setPw2] = useState("");
    const [msg, setMsg] = useState(null);
    const token = localStorage.getItem("token") || "";
    async function onSubmit(e) {
        var _a, _b;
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
        }
        catch (err) {
            setMsg(((_b = (_a = err === null || err === void 0 ? void 0 : err.response) === null || _a === void 0 ? void 0 : _a.data) === null || _b === void 0 ? void 0 : _b.detail) || "Failed to update password.");
        }
    }
    return (_jsxs("div", { style: { maxWidth: 420, margin: "72px auto", fontFamily: "sans-serif" }, children: [_jsx("h2", { children: "Set a new password" }), _jsx("p", { children: "You\u2019re required to set a new password before continuing." }), _jsxs("form", { onSubmit: onSubmit, children: [_jsxs("div", { style: { marginBottom: 12 }, children: [_jsx("label", { children: "New password" }), _jsx("input", { type: "password", value: pw1, onChange: (e) => setPw1(e.target.value), style: { width: "100%", padding: 8 }, required: true, minLength: 8 })] }), _jsxs("div", { style: { marginBottom: 12 }, children: [_jsx("label", { children: "Confirm new password" }), _jsx("input", { type: "password", value: pw2, onChange: (e) => setPw2(e.target.value), style: { width: "100%", padding: 8 }, required: true, minLength: 8 })] }), msg && _jsx("div", { style: { color: "crimson", marginBottom: 12 }, children: msg }), _jsx("button", { type: "submit", style: { padding: "8px 16px" }, children: "Update Password" })] })] }));
}
