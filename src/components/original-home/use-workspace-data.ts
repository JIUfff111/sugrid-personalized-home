"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { WarehouseOption } from "@/modules/dashboard/overview";
import { requestData } from "@/lib/workspace-api";

export const WarehouseContext = createContext<WarehouseOption[]>([]);
export const useWarehouses = () => useContext(WarehouseContext);

type Result<T> = { path: string; revision: number; data?: T; error: string };

export function purchasesChanged() {
  window.dispatchEvent(new Event("purchases-changed"));
}

// A response belongs to exactly one query. Never show the previous warehouse's rows
// while a new query is in flight, including when the user switches pages mid-request.
export function useWorkspaceData<T>(path: string | null) {
  const [result, setResult] = useState<Result<T>>();
  const [revision, setRevision] = useState(0);
  const retry = useCallback(() => setRevision(value => value + 1), []);
  useEffect(() => {
    if (!path || !/^\/api\/(dashboard|inventory|purchase-orders)(\?|$)/.test(path)) return;
    window.addEventListener("purchases-changed", retry);
    return () => window.removeEventListener("purchases-changed", retry);
  }, [path, retry]);
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    const { signal } = controller;
    requestData<T>(path, { signal }).then(data => {
      if (!signal.aborted) setResult({ path, revision, data, error: "" });
    }).catch(reason => {
      if (!signal.aborted) setResult({ path, revision, error: reason instanceof Error ? reason.message : "读取失败，请重试" });
    });
    return () => controller.abort();
  }, [path, revision]);
  const current = result?.path === path && result.revision === revision ? result : undefined;
  return { data: current?.data, error: current?.error || "", loading: !!path && !current, retry };
}
