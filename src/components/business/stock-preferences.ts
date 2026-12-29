import { restoreColumns } from "@/modules/inventory/columns";
import { useSession } from "../original-home/SessionProvider";

export function useStockPreferences() {
  const { user, testMode } = useSession();
  const viewer = user?.role === "viewer";
  const preferenceKey = `sugrid.inventory.columns.v1.${testMode}.${user?.id}.${user?.role}`;
  function readSettings() {
    try {
      return restoreColumns(JSON.parse(localStorage.getItem(preferenceKey) || "null"), !viewer);
    } catch {
      return restoreColumns(null, !viewer);
    }
  }
  return { preferenceKey, readSettings, viewer };
}
