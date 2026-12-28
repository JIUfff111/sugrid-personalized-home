import type { Destination } from "./position";

export type StatusDefinition = {
  id: string;
  name: string;
  color: string;
  allowStockOperations: boolean;
  isActive: boolean;
  machineCount: number;
  revision: string;
};

export type BusinessCapabilities = { sales: boolean; rentals: boolean; transfers: boolean; supplierReturns: boolean };
export type BlockedMachine = { id: string; sn?: string; reason: string };
export type StatusMachine = {
  id: string;
  sn: string;
  itemNumber: string;
  brand: string;
  model: string;
  warehouseId: string;
  warehouseName: string;
  status: string;
  destination: Destination;
  currentStatusRecordId: string | null;
  customStatusName: string;
  revision: string;
  locationType: "warehouse" | "external";
  location: string;
  responsiblePerson: string;
  businessCapabilities: BusinessCapabilities;
  undoMovementId: string | null;
};
export type StatusPreview = { eligible: StatusMachine[]; blocked: BlockedMachine[]; definitions: StatusDefinition[] };
export type StatusReceipt = {
  inventoryIds: string[];
  count: number;
  movementIds: Record<string, string>;
  revisions: Record<string, string>;
  expectedRecordIds: Record<string, string | null>;
  items: StatusMachine[];
};

export type EditFields = {
  sn: string;
  itemNumber: string;
  productType: string;
  brand: string;
  model: string;
  year: number | null;
  cpu: string;
  ram: string;
  gpu: string;
  storage: string;
  screen: string;
  color: string;
  touchScreen: boolean | null;
  purchasePrice?: number;
  remark: string;
};
export type InventoryEditData = {
  inventoryId: string;
  revision: string;
  fields: EditFields;
  brands: string[];
  history: { id: string; actorName: string; createdAt: string; beforeData: Partial<EditFields>; afterData: Partial<EditFields> }[];
  canEdit: boolean;
  lockedFields: (keyof EditFields)[];
  canChangeAsset: boolean;
  assetBlockedReason: string;
};
export type EditReceipt = { inventoryId: string; revision: string; changed: boolean };
