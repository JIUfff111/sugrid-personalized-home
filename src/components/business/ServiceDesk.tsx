import { RentalDesk } from "./service-rental";
import { AfterSalesDesk } from "./service-after-sales";

export function ServiceDesk({ entry }: { entry: "rental" | "service" | "serviceStock" }) {
  return entry === "rental" ? <RentalDesk /> : <AfterSalesDesk stock={entry === "serviceStock"} />;
}
