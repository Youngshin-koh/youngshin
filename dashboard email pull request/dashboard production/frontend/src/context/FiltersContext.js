import { jsx as _jsx } from "react/jsx-runtime";
// frontend/src/context/FiltersContext.tsx
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { getRespondMeta } from "../services/api";
const FiltersContext = createContext(undefined);
function parsePeriod(p) {
    try {
        // e.g. "Aug-25" -> "01-Aug-25"
        return new Date(Date.parse("01-" + p));
    }
    catch {
        return new Date(0);
    }
}
function normKey(s) {
    return String(s || "").trim().toLowerCase();
}
export function FiltersProvider({ children }) {
    const [filters, setFilters] = useState({
        entities: [],
        checkTypes: [],
        statuses: [],
        withWhom: [],
        period: "Current",
    });
    const [entities, setEntities] = useState([]);
    const [checkTypes, setCheckTypes] = useState([]);
    const [statuses, setStatuses] = useState([]);
    const [withWhom, setWithWhom] = useState([]);
    const [periods, setPeriods] = useState([]);
    const [loadingMeta, setLoadingMeta] = useState(false);
    // period -> timestamp map (normalized key)
    const [periodTs, setPeriodTs] = useState({});
    // single label fallback from backend (meta.lastFileLabel)
    const [fallbackLabel, setFallbackLabel] = useState("");
    useEffect(() => {
        let alive = true;
        (async () => {
            var _a, _b, _c, _d, _e, _f, _g;
            setLoadingMeta(true);
            try {
                // No token needed anymore
                const meta = await getRespondMeta();
                if (!alive)
                    return;
                setEntities((_a = meta === null || meta === void 0 ? void 0 : meta.entities) !== null && _a !== void 0 ? _a : []);
                setCheckTypes((_b = meta === null || meta === void 0 ? void 0 : meta.checkTypes) !== null && _b !== void 0 ? _b : []);
                setStatuses((_c = meta === null || meta === void 0 ? void 0 : meta.statuses) !== null && _c !== void 0 ? _c : []);
                setWithWhom((_d = meta === null || meta === void 0 ? void 0 : meta.withWhom) !== null && _d !== void 0 ? _d : []);
                const sorted = [...((_e = meta === null || meta === void 0 ? void 0 : meta.periods) !== null && _e !== void 0 ? _e : [])].sort((a, b) => parsePeriod(a).getTime() - parsePeriod(b).getTime());
                setPeriods(sorted);
                const map = {};
                ((_f = meta === null || meta === void 0 ? void 0 : meta.files) !== null && _f !== void 0 ? _f : []).forEach((f) => {
                    const p = f === null || f === void 0 ? void 0 : f.period;
                    const ts = (f === null || f === void 0 ? void 0 : f.ts) || (f === null || f === void 0 ? void 0 : f.timestamp);
                    if (p && ts)
                        map[normKey(p)] = String(ts);
                });
                setPeriodTs(map);
                setFallbackLabel((_g = meta === null || meta === void 0 ? void 0 : meta.lastFileLabel) !== null && _g !== void 0 ? _g : "");
            }
            catch {
                if (!alive)
                    return;
                // Safe defaults
                setEntities([]);
                setCheckTypes([]);
                setStatuses([]);
                setWithWhom([]);
                setPeriods([]);
                setPeriodTs({});
                setFallbackLabel("");
            }
            finally {
                if (alive)
                    setLoadingMeta(false);
            }
        })();
        return () => {
            alive = false;
        };
    }, []);
    const resetFilters = () => setFilters({
        entities: [],
        checkTypes: [],
        statuses: [],
        withWhom: [],
        period: "Current",
    });
    const currentPeriodLabel = useMemo(() => {
        if (filters.period && filters.period !== "Current")
            return filters.period;
        return periods.length ? periods[periods.length - 1] : "Current";
    }, [filters.period, periods]);
    const lastFileLabel = useMemo(() => {
        // Prefer timestamp for the selected period
        const key = normKey(currentPeriodLabel);
        const ts = periodTs[key];
        if (ts)
            return `${currentPeriodLabel} • ${ts}`;
        if (fallbackLabel)
            return fallbackLabel;
        return currentPeriodLabel || "";
    }, [currentPeriodLabel, periodTs, fallbackLabel]);
    return (_jsx(FiltersContext.Provider, { value: {
            filters,
            setFilters,
            resetFilters,
            entities,
            checkTypes,
            statuses,
            withWhom,
            periods,
            loadingMeta,
            currentPeriodLabel,
            lastFileLabel,
        }, children: children }));
}
export function useFilters() {
    const ctx = useContext(FiltersContext);
    if (!ctx)
        throw new Error("useFilters must be used within FiltersProvider");
    return ctx;
}
