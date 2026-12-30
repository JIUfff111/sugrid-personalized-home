export interface SourceInspection {
  sourceRoot: string;
  databasePath: string;
  sourcePort: number;
  servicePort: number;
  schemaVersion: number;
  userCount: number;
  inventoryCount: number;
  purchaseCount: number;
  fingerprint: string;
  canResume?: boolean;
}

export type FirstInstallOptions =
  | { initialAdminHash: string; sourceHandoff?: never }
  | { sourceHandoff: Pick<SourceInspection, "sourceRoot" | "fingerprint">; initialAdminHash?: never };

export function validateInspection(source: SourceInspection) {
  const validText = [source?.sourceRoot, source?.databasePath, source?.fingerprint].every(
    (value) => typeof value === "string" && value.trim(),
  );
  const validPorts = [source?.sourcePort, source?.servicePort].every(
    (port) => Number.isInteger(port) && port >= 1 && port <= 65535,
  );
  const validCounts = [source?.schemaVersion, source?.userCount, source?.inventoryCount, source?.purchaseCount]
    .every((count) => Number.isSafeInteger(count) && count >= 0);
  if (!validText || !validPorts || !validCounts || !source.schemaVersion || !source.userCount) {
    throw new Error("未能完整读取来源数据库，请检查项目目录后重试。");
  }
  return source;
}

export function handoffOptions(source: SourceInspection | null, confirmed: boolean): FirstInstallOptions | null {
  if (!source || !confirmed) return null;
  return { sourceHandoff: { sourceRoot: source.sourceRoot, fingerprint: source.fingerprint } };
}

export function resumeOptions(source: SourceInspection | null, confirmed: boolean) {
  if (source?.canResume !== true) return null;
  return handoffOptions(source, confirmed)?.sourceHandoff ?? null;
}
