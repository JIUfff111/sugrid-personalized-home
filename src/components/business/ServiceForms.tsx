import { useState } from "react";
import type { TicketDetail } from "@/modules/after-sales/read";
import type { SaleSource, SoldMachines } from "@/modules/after-sales/sources";
import { actionName, matchesSerial, serviceTypes, type ServiceAction, type ServiceType } from "@/modules/after-sales/workflow";
import type { SaleDevice } from "@/modules/sales/types";
import { entryHref } from "../original-home/home-entries";
import { IntentLink } from "../original-home/IntentLink";
import { useWorkspaceData } from "../original-home/use-workspace-data";
import { RequestState } from "./InventoryRequest";
import { ListPages, ListSearch } from "./ListTools";
import { field, OperationReview } from "./OperationReview";
import { money } from "./sale-entry";
import { Field, Pick } from "./service-actions";
import { ActionDialog } from "./WorkControls";
import { CopyValue } from "./CopyValue";

export type ServiceReceipt = { id: string; afterSaleNo: string; inventoryId: string; receiptNo?: string; stockStatus?: string };
type Props = { close: () => void; saved: (result: ServiceReceipt) => void };
const path = "/api/after-sales";
const price = (amount: number | null) => amount == null ? "待核实" : money(amount);
const refundLabel = "实物已收回、验收合格且原渠道已退款";

export function SaleSnapshot({ source, link }: { source: SaleSource; link?: boolean }) {
  return <dl className="svc-summary">
    <div><dt>原销售单</dt><dd>{link && source.salesRecordId
      ? <><IntentLink className="svc-link" href={entryHref("records", { recordId: source.salesRecordId })}>{source.recordNo || "查看销售单"}</IntentLink>
        <CopyValue iconOnly label="销售单号" value={source.recordNo} /></>
      : <CopyValue label="销售单号" value={source.recordNo} fallback="历史销售" />}</dd>
      {source.saleOrderNo && <dd><CopyValue label="销售订单号" value={source.saleOrderNo} /></dd>}</div>
    <div><dt>销售日期 / 渠道</dt><dd>{[source.saleDate, source.saleChannel].filter(Boolean).join(" · ") || "—"}</dd></div>
    <div><dt>原售价 / 采购成本</dt><dd>{price(source.sellingPrice)} / {price(source.purchasePrice)}</dd></div>
    <div><dt>原仓</dt><dd>{source.warehouseName || "待核实"}</dd></div>
  </dl>;
}

function RefundFields({ source }: { source: SaleSource }) {
  return <>
    <Field label="原渠道退款金额" kind="fixed" value={price(source.sellingPrice)} />
    <Field label="恢复库存仓库" kind="fixed" value={source.warehouseName} />
    <div className="desk-wide"><Pick label={refundLabel} options={["待核对", "均已完成"]} /></div>
    <p className="desk-note desk-wide">按原售价登记退款凭证，原机将直接回到正式库存。</p>
  </>;
}

function Register({ source, refund, reset, close, saved }: Props & { source: SaleSource; refund: boolean; reset: () => void }) {
  const [type, setType] = useState<ServiceType>(refund ? "customer_return" : "repair");
  const returning = type === "customer_return";
  function prepare(data: FormData) {
    const issueType = field(data, "售后原因");
    if (!issueType) return "请填写售后原因";
    if (returning && field(data, refundLabel) !== "均已完成") return "请核对收货、验收和原渠道退款";
    return { inventoryId: source.inventoryId, expectedRevision: source.revision, resolutionType: type, issueType,
      customerName: field(data, "客户姓名"), customerPhone: field(data, "联系电话"), issueDescription: field(data, "问题描述"),
      remark: field(data, "备注"), returnTrackingNo: field(data, "寄回运单号"), refundConfirmed: returning };
  }
  return <OperationReview path={path} method="POST" wide title="新增售后" confirm={returning ? "确认退款入库" : "确认登记"}
    prepare={prepare} close={close} saved={saved} summary={<>
      <div className="svc-brief"><strong>{source.product} · <CopyValue label="SN" value={source.sn} /></strong><span>{source.config}</span></div>
      <SaleSnapshot source={source} />
    </>}>
    <Pick label="售后类型" value={serviceTypes[type]} options={Object.values(serviceTypes)}
      change={label => setType((Object.keys(serviceTypes) as ServiceType[]).find(key => serviceTypes[key] === label)!)} />
    <Field label="售后原因" placeholder="填写原因" />
    {returning && <RefundFields source={source} />}
    <Field label="客户姓名" /><Field label="联系电话" />
    <Field label="寄回运单号" wide /><Field label="问题描述" kind="note" /><Field label="备注" kind="note" />
    <button className="svc-link" type="button" onClick={reset}>重新选择已售设备</button>
  </OperationReview>;
}

export function NewCase({ id, sn, saleId, refund, ...props }: Props & { id: string; sn: string; saleId: string; refund: boolean }) {
  const [search, setSearch] = useState(sn);
  const [page, setPage] = useState(1);
  const [source, select] = useState<SaleSource>();
  const [direct, setDirect] = useState(!!id);
  const query = new URLSearchParams({ resource: "sold", search, inventoryId: direct ? id : "", page: String(page) });
  const { data, error, retry } = useWorkspaceData<SoldMachines>(source ? null : `${path}?${query}`);
  function reset() {
    select(undefined);
    setDirect(false);
    setSearch("");
    setPage(1);
  }
  if (source) return <Register {...props} source={source} refund={refund} reset={reset} />;
  const machine = data?.items[0];
  const mismatch = direct && saleId && machine && saleId !== machine.salesRecordId;
  if (direct && machine && !mismatch && !machine.blocked) select(machine);
  return <ActionDialog title="新增售后 · 核对原销售" wide onClose={props.close}>
    {direct ? <button className="svc-link" onClick={reset}>查找其他已售设备</button> : <div className="svc-search">
      <ListSearch value={search} change={value => { setSearch(value); setPage(1); }} placeholder="搜索原销售单号、型号、设备编号或 SN" />
    </div>}
    {!data ? <RequestState error={error} retry={retry} /> : <>
      <div className="svc-picks">{data.items.map(row => {
        const reason = mismatch ? "已有后续销售，请核对最近销售单" : row.blocked;
        return <button type="button" key={row.inventoryId} disabled={!!reason} onClick={() => select(row)}>
          <span>{row.product} · {row.sn}<small>{[row.recordNo, row.saleChannel, row.warehouseName, price(row.sellingPrice)].filter(Boolean).join(" · ")}</small></span>
          <span className={reason ? "svc-blocked" : "svc-link"}>{reason || "登记售后"}</span>
        </button>;
      })}</div>
      {!data.total && <p className="desk-note">未找到对应的已售设备，请核对销售单或 SN。</p>}
      {data.totalPages > 1 && <ListPages data={data} turn={setPage} />}
    </>}
  </ActionDialog>;
}

type Options = { items: SaleDevice[]; total: number; page: number; totalPages: number };
function Replacement({ selected, choose }: { selected?: SaleDevice; choose: (item: SaleDevice) => void }) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const query = new URLSearchParams({ resource: "replacements", search, page: String(page), pageSize: "8" });
  const { data, error, retry } = useWorkspaceData<Options>(`${path}?${query}`);
  return <>
    <div className="svc-search desk-wide" onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }}>
      <ListSearch value={search} change={value => { setSearch(value); setPage(1); }} placeholder="替换机 SN、编号、型号或配置" />
    </div>
    <div className="desk-wide">
      {!data ? <RequestState error={error} retry={retry} /> : <>
        <div className="svc-picks svc-replacements">{data.items.map(item => <button type="button" key={item.id}
          aria-pressed={selected?.id === item.id} onClick={() => choose(item)}>
          <span>{item.product} · {item.sn}<small>{item.warehouseName} · {item.config}</small></span>
          <span className="svc-link">{selected?.id === item.id ? "已选" : "选择"}</span>
        </button>)}</div>
        {!data.total && <p className="desk-note">没有匹配的在仓可售设备。</p>}
        {data.totalPages > 1 && <ListPages data={data} turn={setPage} />}
      </>}
    </div>
    <Field label="本次预留替换机" kind="fixed" wide key={selected?.id} value={selected ? `${selected.product} · ${selected.sn} · ${selected.warehouseName}` : ""} />
    <Field label="交接备注" kind="note" />
  </>;
}

export function CaseAction({ item, action, close, saved }: Props & { item: TicketDetail; action: ServiceAction }) {
  const [machine, choose] = useState<SaleDevice>();
  const title = actionName(item, action);
  const cancel = action === "cancel";
  const verifyReturn = cancel && item.stockStatus === "stored" && item.resolutionType === "exchange";
  const inspect = action === "restock";
  const refund = action === "customer_return";
  function prepare(data: FormData) {
    const value = (key: string) => field(data, key);
    const payload = { id: item.id, expectedRevision: item.revision, action, expectedReplacementInventoryId: item.reservedReplacementId };
    switch (action) {
      case "receive": case "update_condition":
        return { ...payload, condition: value("机器状况"), note: value("核验备注") };
      case "start_processing": case "update_progress":
        if (action === "update_progress" && !value("处理进展")) return "请填写本次处理进展";
        return { ...payload, processingNote: value("处理进展") };
      case "reserve_exchange":
        if (!machine) return "请选择替换机";
        return { ...payload, replacementInventoryId: machine.id, expectedSn: machine.sn, processingNote: value("交接备注") };
      case "release_exchange": return { ...payload, processingNote: value("交接备注") };
      case "ship_exchange": {
        const confirmedReplacementSn = value("实发替换机 SN");
        const shippingTrackingNo = value("寄出运单号");
        if (!matchesSerial(confirmedReplacementSn, item.reservedReplacementSn || "")) return "实发 SN 与已预留替换机不符，请核对实物";
        if (!shippingTrackingNo) return "请填写寄出运单号";
        if (shippingTrackingNo.toLowerCase() === item.returnTrackingNo?.trim().toLowerCase()) return "寄出运单号不能与寄回运单号相同";
        return { ...payload, confirmedReplacementSn, shippingTrackingNo, resolutionNote: value("发货备注") };
      }
      case "restock": {
        const passed = value("原机去向") === "复检合格，转正式库存";
        if (!value("检查结果")) return "请填写原机检查结果";
        return { ...payload, action: passed ? "restock" : "update_condition", passed, condition: value("检查结果"), note: value("处置备注") };
      }
      case "customer_return": case "repair_complete": case "cancel":
        if (verifyReturn && value("原机已交还客户") !== "已交还") return "请确认已经实际交还客户原机";
        if (refund && value(refundLabel) !== "均已完成") return "请确认实物已验收且原渠道已退款";
        return { ...payload, originalReturnedToCustomer: verifyReturn, refundConfirmed: refund,
          resolutionNote: value(cancel ? "取消原因" : "处理结果") };
    }
  }
  return <OperationReview path={path} method="PATCH" title={title} close={close} saved={saved} prepare={prepare}
    wide={action === "reserve_exchange"} confirm={inspect ? "确认检查结果" : action === "repair_complete" ? "确认交还" : undefined} summary={<>
      <div className="svc-brief"><strong>{item.afterSaleNo} · {serviceTypes[item.resolutionType]}</strong><span>{item.issueType}</span></div>
      <div className="svc-route"><span>原机</span><strong>{item.product} · <CopyValue label="原机 SN" value={item.sn} /></strong><span>{item.warehouseName}</span></div>
      {item.reservedReplacementSn && <div className="svc-route"><span>已预留</span><strong>{item.reservedReplacementSn}</strong></div>}
      {item.returnTrackingNo && <p className="desk-note">寄回运单　<CopyValue label="寄回运单" value={item.returnTrackingNo} /></p>}
      {action === "release_exchange" && <p className="desk-note">解除后可重新预留，原机继续暂存。</p>}
      {action === "ship_exchange" && <p className="desk-note">发出后替换机出库，原机继续暂存，复检后再上架。</p>}
      {action === "repair_complete" && <p className="desk-note">请在实际交还客户后确认，本次维修将办结。</p>}
      {cancel && <p className="desk-note">取消整张工单后原机恢复已售{item.reservedReplacementId && "，同时释放预留"}。</p>}
    </>}>
    {(action === "receive" || action === "update_condition") && <>
      <Field label="机器状况" wide value={item.receivedCondition || ""} /><Field label="核验备注" kind="note" value={item.receivedNote || ""} />
    </>}
    {(action === "start_processing" || action === "update_progress") && <Field label="处理进展" kind="note" />}
    {action === "reserve_exchange" && <Replacement selected={machine} choose={choose} />}
    {action === "release_exchange" && <Field label="交接备注" kind="note" />}
    {action === "ship_exchange" && <><Field label="实发替换机 SN" placeholder="扫描实物 SN" /><Field label="寄出运单号" /><Field label="发货备注" kind="note" /></>}
    {inspect && <>
      <Pick label="原机去向" options={["继续暂存", "复检合格，转正式库存"]} /><Field label="检查结果" />
      <Field label="处置备注" kind="note" value={item.receivedNote || ""} />
    </>}
    {verifyReturn && <Pick label="原机已交还客户" options={["待确认", "已交还"]} />}
    {refund && item.source && <RefundFields source={item.source} />}
    {(refund || cancel || action === "repair_complete") && <Field label={cancel ? "取消原因" : "处理结果"} kind="note" />}
  </OperationReview>;
}
