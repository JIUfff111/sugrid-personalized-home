import { displayTime, invalid, mutate, text, timestamp, type Data } from "@/lib/trade";
import { buyout, cancelBuyout, receive } from "./disposition";
import { editOrder, rent } from "./orders";
import { correctPeriods, renew } from "./periods";
import { rentalDetail } from "./read";
import { settle } from "./settlement";
import { currentOrder, machine, recordFollowUp, type Context } from "./support";

function change(ctx: Context, body: Data) {
  const order = currentOrder(body, ctx.today);
  const { orderKey } = order;
  const action = text(body.action);
  const id = body.rentalId || body.id;
  if (action.startsWith("settlement_")) return { orderKey, entryId: settle(ctx, order, body) };
  switch (action) {
    case "edit_order_info": return { orderKey: editOrder(ctx, order, body) };
    case "correct_periods": return { orderKey, rentalIds: correctPeriods(ctx, order, body) };
    case "renew": case "renew_batch": return { orderKey, rentalIds: renew(ctx, order, body) };
    case "return": case "return_order": return { orderKey, rentalIds: receive(ctx, order, body) };
    case "exception": recordFollowUp(ctx, order, machine(order, id), body); return { orderKey };
    case "buyout": return { orderKey, ...buyout(ctx, order, machine(order, id), body) };
    case "cancel_buyout": cancelBuyout(ctx, order, machine(order, id, false), body); return { orderKey };
    default: invalid("未知的租赁操作");
  }
}

export function writeRental(actor: string, method: "POST" | "PATCH", input: unknown) {
  return mutate(actor, method === "POST" ? "rental:open" : "rental:change", input, body => {
    const now = timestamp();
    const ctx = { actor, now, today: displayTime(now).slice(0, 10) };
    const result = method === "POST" ? rent(ctx, body) : change(ctx, body);
    const order = rentalDetail(result.orderKey, ctx.today);
    return { ...result, id: order.orderId || order.machines[0].id, rentalNo: order.rentalNo,
      revision: order.revision, settlement: order.settlement };
  });
}
