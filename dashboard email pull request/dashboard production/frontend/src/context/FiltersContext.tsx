// frontend/src/context/FiltersContext.tsx
import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import { getRespondMeta, type RespondMeta } from "../services/api";

type FiltersState = {
  entities: string[];
  checkTypes: string[];
  statuses: string[];
  withWhom: string[];
  period: string; // "Current" or explicit like "Jul-25"
};

type FiltersContextType = {
  filters: FiltersState;
  setFilters: React.Dispatch<React.SetStateAction<FiltersState>>;
  resetFilters: () => void;

  // options loaded from backend meta
  entities: string[];
  checkTypes: string[];
  statuses: string[];
  withWhom: string[];
  periods: string[];

  // meta / UI helpers
  loadingMeta: boolean;
  currentPeriodLabel: string;
  lastFileLabel?: string; // human-readable label for header
};

const FiltersContext = createContext<FiltersContextType | undefined>(undefined);

function parsePeriod(p: string): Date {
  try {
    // e.g. "Aug-25" -> "01-Aug-25"
    return new Date(Date.parse("01-" + p));
  } catch {
    return new Date(0);
  }
}

function normKey(s: string) {
  return String(s || "").trim().toLowerCase();
}

export function FiltersProvider({ children }: { children: React.ReactNode }) {
  const [filters, setFilters] = useState<FiltersState>({
    entities: [],
    checkTypes: [],
    statuses: [],
    withWhom: [],
    period: "Current",
  });

  const [entities, setEntities] = useState<string[]>([]);
  const [checkTypes, setCheckTypes] = useState<string[]>([]);
  const [statuses, setStatuses] = useState<string[]>([]);
  const [withWhom, setWithWhom] = useState<string[]>([]);
  const [periods, setPeriods] = useState<string[]>([]);
  const [loadingMeta, setLoadingMeta] = useState<boolean>(false);

  // period -> timestamp map (normalized key)
  const [periodTs, setPeriodTs] = useState<Record<string, string>>({});
  // single label fallback from backend (meta.lastFileLabel)
  const [fallbackLabel, setFallbackLabel] = useState<string>("");

  useEffect(() => {
    let alive = true;

    (async () => {
      setLoadingMeta(true);
      try {
        // No token needed anymore
        const meta: RespondMeta = await getRespondMeta();
        if (!alive) return;

        setEntities(meta?.entities ?? []);
        setCheckTypes(meta?.checkTypes ?? []);
        setStatuses(meta?.statuses ?? []);
        setWithWhom(meta?.withWhom ?? []);

        const sorted = [...(meta?.periods ?? [])].sort(
          (a, b) => parsePeriod(a).getTime() - parsePeriod(b).getTime()
        );
        setPeriods(sorted);

        const map: Record<string, string> = {};
        (meta?.files ?? []).forEach((f: any) => {
          const p = f?.period;
          const ts = f?.ts || f?.timestamp;
          if (p && ts) map[normKey(p)] = String(ts);
        });
        setPeriodTs(map);

        setFallbackLabel(meta?.lastFileLabel ?? "");
      } catch {
        if (!alive) return;
        // Safe defaults
        setEntities([]);
        setCheckTypes([]);
        setStatuses([]);
        setWithWhom([]);
        setPeriods([]);
        setPeriodTs({});
        setFallbackLabel("");
      } finally {
        if (alive) setLoadingMeta(false);
      }
    })();

    return () => {
      alive = false;
    };
  }, []);

  const resetFilters = () =>
    setFilters({
      entities: [],
      checkTypes: [],
      statuses: [],
      withWhom: [],
      period: "Current",
    });

  const currentPeriodLabel = useMemo(() => {
    if (filters.period && filters.period !== "Current") return filters.period;
    return periods.length ? periods[periods.length - 1] : "Current";
  }, [filters.period, periods]);

  const lastFileLabel = useMemo(() => {
    // Prefer timestamp for the selected period
    const key = normKey(currentPeriodLabel);
    const ts = periodTs[key];

    if (ts) return `${currentPeriodLabel} • ${ts}`;
    if (fallbackLabel) return fallbackLabel;
    return currentPeriodLabel || "";
  }, [currentPeriodLabel, periodTs, fallbackLabel]);

  return (
    <FiltersContext.Provider
      value={{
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
      }}
    >
      {children}
    </FiltersContext.Provider>
  );
}

export function useFilters() {
  const ctx = useContext(FiltersContext);
  if (!ctx) throw new Error("useFilters must be used within FiltersProvider");
  return ctx;
}
