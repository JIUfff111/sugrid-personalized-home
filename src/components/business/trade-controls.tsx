import { useState } from "react";
import { IntentLink } from "../original-home/IntentLink";
import { devices } from "../original-home/inventory-totals";
import { ListSearch } from "./ListTools";
import { ActionDialog } from "./WorkControls";

export function TradeEmpty({ reset }: { reset: () => void }) {
  return <div className="work-empty" role="status">没有匹配的记录
    <button type="button" onClick={reset}>清空筛选</button>
  </div>;
}

export function StockSelection({ selected, change, supplier, excluded = [] }: {
  selected: string[];
  change: (codes: string[]) => void;
  supplier?: string;
  excluded?: string[];
}) {
  const [query, setQuery] = useState("");
  const term = query.trim().toLowerCase();
  const rows = devices.filter(item => (!supplier || item.from === supplier)
    && !excluded.includes(item.code)
    && [item.model, item.sn, item.code, item.warehouse].some(value => value.toLowerCase().includes(term)));
  return (
    <div className="trade-picker">
      <ListSearch value={query} change={setQuery} placeholder="筛选型号、编号或 SN" />
      {rows.map(item => (
        <label key={item.code} className="trade-line">
          <input className="desk-check" type="checkbox" checked={selected.includes(item.code)}
            onChange={event => change(event.target.checked ? [...selected, item.code] : selected.filter(code => code !== item.code))} />
          <span>{item.model}<small>{item.code} · {item.sn}</small></span>
          <span>{supplier ? `¥${item.cost.toLocaleString("zh-CN")}` : item.warehouse}</span>
        </label>
      ))}
      {!rows.length && (term ? <TradeEmpty reset={() => setQuery("")} /> : <p className="desk-note">暂无可选设备</p>)}
    </div>
  );
}

export function TradeConfirmation({ action, scope, close, print = false }: {
  action: string;
  scope: string;
  close: () => void;
  print?: boolean;
}) {
  const [confirmed, setConfirmed] = useState(false);
  return (
    <ActionDialog title={confirmed ? "核对完成" : action} onClose={close} footer={<>
      <button type="button" className="desk-secondary" onClick={close}>{confirmed ? "关闭" : "返回检查"}</button>
      {!confirmed && <button type="button" className="button button-primary work-action" onClick={() => setConfirmed(true)}>
        确认{action}
      </button>}
      {confirmed && print && <IntentLink href="/settings/print/preview?ids=SC-1028" className="button button-primary work-action">预览示例标签</IntentLink>}
    </>}>
      <p className="trade-scope">{scope}</p>
      <p className="desk-note" role="status">{confirmed ? `${action}流程已预览，演示数据未写入。` : "仅供演示，确认后可返回当前页面。"}</p>
    </ActionDialog>
  );
}
