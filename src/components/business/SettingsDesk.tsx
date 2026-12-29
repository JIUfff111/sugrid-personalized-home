import { AccountDirectory } from "./AccountDirectory";
import { PersonalAccount } from "./PersonalAccount";
import { LabelDesigner } from "./settings-print";
import { Workbooks } from "./settings-workbooks";
import { DataManager } from "./settings-data";

export function SettingsDesk({ entry }: { entry: "account" | "users" | "print" | "data" | "workbook" }) {
  switch (entry) {
    case "account": return <PersonalAccount />;
    case "users": return <AccountDirectory />;
    case "print": return <LabelDesigner />;
    case "data": return <DataManager />;
    case "workbook": return <Workbooks />;
  }
}
