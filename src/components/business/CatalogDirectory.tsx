import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { useId, useRef, useState, type FormEvent } from "react";
import type { CatalogList, CatalogRecord } from "@/modules/catalog/management";
import { requestData, RequestError } from "@/lib/workspace-api";
import { productBrand, productName } from "@/lib/product";
import { entryHref } from "../original-home/home-entries";
import { IntentLink } from "../original-home/IntentLink";
import { usePageRoute } from "../original-home/page-route";
import { useWorkspaceData } from "../original-home/use-workspace-data";
import { usePageChanges } from "../original-home/WorkPages";
import { ListSearch } from "./ListTools";
import { ActionDialog, Choice } from "./WorkControls";
import { ModelFields, modelOptions, SupplierFields } from "./CatalogFields";
import "./catalog-directory.css";

const definitions = {
  suppliers: { title: "供应商", api: "/api/suppliers", placeholder: "名称、联系人、电话或地址", columns: ["供应商名称", "联系人", "联系电话", "地址"] },
  sku: { title: "手工 SKU", api: "/api/manual-skus", placeholder: "品牌、型号或年份", columns: ["型号", "产品类型", "品牌", "规格"] },
};
const filters = [["", "全部"], ["active", "已启用"], ["inactive", "已停用"]] as const;
type Panel = { action: "edit"; item?: CatalogRecord } | { action: "details" | "toggle" | "remove"; item: CatalogRecord };
type ChangeResult = { item: CatalogRecord } | { id: string; retainedForHistory: boolean };

function titleOf(row: CatalogRecord) {
  return row.kind === "supplier" ? row.name : productName(row);
}

function purchaseLink(item: CatalogRecord) {
  return item.kind === "supplier"
    ? entryHref("purchase", { supplierId: item.id, supplierName: item.name })
    : entryHref("purchase", { manualSkuId: item.id, modelName: item.model });
}

function details(item: CatalogRecord) {
  if (item.kind === "supplier") return [
    ["联系人", item.contact], ["联系电话", item.phone], ["地址", item.address], ["备注", item.remark],
  ];
  return [["产品类型", item.productType], ["年份", item.year?.toString()],
    ...modelOptions.map(([key, label]) => [label, item[key].join("、")])];
}

function summary(item: Extract<CatalogRecord, { kind: "manual" }>) {
  const values = modelOptions.flatMap(([key]) => item[key]);
  if (!values.length) return "—";
  return values.slice(0, 3).join(" · ") + (values.length > 3 ? ` 等 ${values.length} 项` : "");
}

function confirmation(panel: Extract<Panel, { item: CatalogRecord }>) {
  const { action, item } = panel;
  if (action === "toggle") return item.status === "active"
    ? "停用后，新采购单将无法选用这条资料。历史记录会保留。"
    : "启用后，采购录入时可以再次选用这条资料。";
  if (item.kind === "manual" && item.referenced) return "该型号已关联采购或库存。移除后将停用并保留历史引用。";
  return item.kind === "supplier" ? "删除后将无法选用或重新创建同名供应商。" : "删除后将从手工 SKU 库移除此型号。";
}

export function CatalogDirectory({ entry }: { entry: keyof typeof definitions }) {
  const { title, api, placeholder, columns } = definitions[entry];
  const { params } = usePageRoute();
  const search = params.get("search") || "";
  const status = params.get("status") || "";
  const page = params.get("page") || "";
  const pageSize = params.get("pageSize") || "";
  const productType = entry === "sku" ? params.get("productType") || "" : "";
  const query = { search, status, productType, page, pageSize };
  const { data, loading, error, retry } = useWorkspaceData<CatalogList>(`${api}?${new URLSearchParams(query)}`);
  const [panel, setPanel] = useState<Panel>();
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const formId = useId();
  const item = panel?.item;
  const toggle = item?.status === "active" ? "停用" : "启用";
  const remove = item?.kind === "manual" && item.referenced ? "移除" : "删除";
  const verb = panel?.action === "remove" ? remove : toggle;
  usePageChanges(panel?.action === "edit" || busy);

  function change(values: Record<string, string>) {
    setNotice("");
    window.history.replaceState(null, "", entryHref(entry, { ...query, page: "", ...values }));
  }

  function open(next?: Panel) {
    if (saving.current) return;
    setProblem("");
    setNotice("");
    setPanel(next);
  }

  async function save(method: "POST" | "PATCH" | "DELETE", fields: Record<string, unknown> = {}) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setProblem("");
    try {
      const result = await requestData<ChangeResult>(api, {
        method, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...fields, id: item?.id, expectedRevision: item?.revision }),
      });
      if ("item" in result) {
        setNotice(panel?.action === "toggle" ? `已${toggle}` : "已保存");
        setPanel({ action: "details", item: result.item });
      } else {
        setNotice(result.retainedForHistory ? "已停用该型号，历史记录已保留" : `已删除${title}`);
        setPanel(undefined);
      }
      retry();
    } catch (reason) {
      setProblem(reason instanceof Error ? reason.message : "资料保存失败，请重试");
      if (reason instanceof RequestError && (reason.status === 409 || reason.status === 404)) retry();
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const fields: Record<string, unknown> = Object.fromEntries(form);
    if (entry === "sku") {
      for (const [key] of modelOptions) {
        // The first input is the option currently being typed. Include it even without Enter.
        const [draft, ...options] = form.getAll(key);
        fields[key] = draft ? [...options, draft] : options;
      }
    }
    void save(item ? "PATCH" : "POST", fields);
  }

  return <>
    <div className="work-toolbar catalog-toolbar">
      <div className="work-tabs" role="group" aria-label="启用状态">
        {filters.map(([value, label]) => <button key={label} aria-pressed={status === value} onClick={() => change({ status: value })}>{label}</button>)}
      </div>
      {entry === "sku" && <Choice label="产品类型" value={productType} placeholder="全部类型"
        options={["", "笔记本电脑", "平板电脑", "手机", "显卡"]} onChange={value => change({ productType: value })} />}
      <ListSearch value={search} change={value => change({ search: value })} placeholder={placeholder} />
      <button className="button button-primary work-action" onClick={() => open({ action: "edit" })}><Plus size={16} />新增{title}</button>
    </div>
    {!panel && notice && <p className="catalog-notice" role="status">{notice}</p>}
    <table className="work-table directory-table catalog-list" aria-busy={loading}>
      <thead><tr>{columns.map(name => <th key={name}>{name}</th>)}<th>状态</th><th>操作</th></tr></thead>
      <tbody>{data?.items.map(row => {
        const inspect = () => open({ action: "details", item: row });
        const brand = row.kind === "manual" ? productBrand(row.brand, row.model) : "";
        return <tr key={row.id}>
          <td><button className="desk-item" onClick={inspect}>
            {row.kind === "supplier" ? row.name : row.model}
            {row.kind === "manual" && row.year && <small>{row.year}</small>}
            <small className="narrow-value">{row.kind === "supplier" ? <>
              <span className="catalog-phone-contact">{row.contact}{row.contact && row.phone && " · "}</span>{row.phone}
            </> : <>{brand}<span className="catalog-phone-contact"> · {row.productType}</span></>}</small>
          </button></td>
          {row.kind === "supplier" ? <><td>{row.contact || "—"}</td><td>{row.phone || "—"}</td><td>{row.address || "—"}</td></>
            : <><td>{row.productType}</td><td>{brand}</td><td>{summary(row)}</td></>}
          <td><span className="activity-dot" data-inactive={row.status === "inactive"}>{row.status === "active" ? "已启用" : "已停用"}</span></td>
          <td><div className="catalog-links">
            {row.status === "active" && <IntentLink className="work-tool" href={purchaseLink(row)}>用于采购</IntentLink>}
            <button className="work-tool" onClick={inspect}>详情<ChevronRight size={15} /></button>
          </div></td>
        </tr>;
      })}</tbody>
    </table>
    {loading && <p className="work-empty" role="status">正在读取{title}…</p>}
    {error && <p className="work-empty" role="alert">{error}<button onClick={retry}>重新读取</button></p>}
    {data && (data.total ? <nav className="stock-pages" aria-label={`${title}分页`}>
      <span>共 {data.total} 条</span>
      <Choice label="每页条数" value={`每页 ${data.pageSize} 条`} options={[20, 50, 100].map(size => `每页 ${size} 条`)}
        onChange={size => change({ pageSize: size.split(" ")[1] })} />
      <button className="icon-button" aria-label="上一页" disabled={data.page === 1} onClick={() => change({ page: String(data.page - 1) })}><ChevronLeft size={16} /></button>
      <span>{data.page} / {data.totalPages}</span>
      <button className="icon-button" aria-label="下一页" disabled={data.page === data.totalPages} onClick={() => change({ page: String(data.page + 1) })}><ChevronRight size={16} /></button>
    </nav> : <div className="work-empty" role="status">{search || status || productType ? <>
      没有符合条件的{title}<button onClick={() => change({ search: "", status: "", productType: "" })}>清空筛选</button>
    </> : `暂无${title}`}</div>)}

    {panel?.action === "edit" && <ActionDialog title={`${item ? "编辑" : "新增"}${title}`} onClose={() => open()} wide={entry === "sku"} footer={<>
      {problem && <p role="alert" className="catalog-error stock-warning">{problem}</p>}
      <button type="button" className="desk-secondary" disabled={busy} onClick={() => open()}>取消</button>
      <button className="button button-primary work-action" type="submit" form={formId} disabled={busy}>{busy ? "保存中…" : "保存"}</button>
    </>}>
      <form id={formId} autoComplete="off" noValidate onSubmit={submit} inert={busy}>
        {entry === "suppliers" ? <SupplierFields item={item?.kind === "supplier" ? item : undefined} />
          : <ModelFields item={item?.kind === "manual" ? item : undefined} />}
      </form>
    </ActionDialog>}
    {panel?.action === "details" && item && <ActionDialog title={`${title}详情`} onClose={() => open()} footer={<>
      <button type="button" className="desk-secondary" onClick={() => open({ action: "edit", item })}>编辑{title}</button>
      {item.status === "active" && <IntentLink className="button button-primary work-action" href={purchaseLink(item)} onClick={() => open()}>用于采购</IntentLink>}
    </>}>
      <div className="desk-caption catalog-caption"><strong>{titleOf(item)}</strong>
        <small>{item.status === "active" ? "已启用" : "已停用"}</small>{notice && <small role="status">{notice}</small>}
      </div>
      <dl className="desk-summary">{details(item).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || "—"}</dd></div>)}</dl>
      {item.kind === "supplier" && item.orderCount > 0 && <p className="desk-note">
        <IntentLink className="profile-link" href={entryHref("orders", { supplierId: item.id })} onClick={() => open()}>查看 {item.orderCount} 张采购单</IntentLink>
        <span>，关联采购单的供应商仅可停用。</span>
      </p>}
      {item.kind === "manual" && item.referenced && <p className="desk-note">已有采购或库存记录，移除时将停用并保留历史引用。</p>}
      <div className="desk-actions catalog-manage">
        <button className="work-tool" onClick={() => open({ action: "toggle", item })}>{toggle}{title}</button>
        {(item.kind === "supplier" ? !item.orderCount : !item.referenced || item.status === "active") &&
          <button className="work-tool" onClick={() => open({ action: "remove", item })}>{remove}{title}</button>}
      </div>
    </ActionDialog>}
    {(panel?.action === "toggle" || panel?.action === "remove") && item && <ActionDialog title={`${verb}${title}`} onClose={() => open()} footer={<>
      <button className="desk-secondary" disabled={busy} onClick={() => open({ action: "details", item })}>返回详情</button>
      <button className="button button-primary work-action" disabled={busy} onClick={() => {
        if (panel.action === "remove") void save("DELETE");
        else void save("PATCH", { status: item.status === "active" ? "inactive" : "active" });
      }}>{busy ? "处理中…" : `确认${verb}`}</button>
    </>}>
      <p className="desk-lead catalog-caption">{titleOf(item)}</p><p className="desk-note">{confirmation(panel)}</p>
      {problem && <p role="alert" className="stock-warning">{problem}</p>}
    </ActionDialog>}
  </>;
}
