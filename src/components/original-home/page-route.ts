import { createContext, useContext } from "react";
import type { WorkTarget } from "./home-entries";

// Hidden panels must continue to read their own address, including repeated SN parameters.
export const PageRoute = createContext<{
  page: WorkTarget;
  params: URLSearchParams;
  switchPage: () => void;
} | null>(null);

export function usePageRoute() {
  return useContext(PageRoute)!;
}
