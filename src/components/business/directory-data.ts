import { purchaseOrders } from "../original-home/home-entries";

export const channels = ["门店零售", "企业采购", "线上商城"];
export const suppliers = purchaseOrders.map(order => order.supplier);
