import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronRight, Plus, RotateCcw, Search, X } from "lucide-react";
import { Choice } from "./WorkControls";
import type { CatalogModel } from "./purchase-entry";
import type { Product, PurchaseLine } from "./purchase-model";
import { emptyModelFilters, indexModels, searchModels, type ModelFilters } from "./purchase-model-search";

type PickerProps = {
  models: CatalogModel[];
  rows: PurchaseLine[];
  directory: Product["sku"];
  product: Product;
  browse: (source: Product["sku"]) => void;
  choose: (model: CatalogModel) => void;
  custom: () => void;
  create: () => void;
};

const pageSize = 40;

export function PurchaseModelPicker({ models, rows, directory, product, browse, choose, custom, create }: PickerProps) {
  const [filters, setFilters] = useState(emptyModelFilters);
  const [limit, setLimit] = useState(pageSize);
  const [cursor, setCursor] = useState(0);
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const scrollTop = useRef(0);
  const index = useMemo(() => indexModels(models, rows), [models, rows]);
  const { matches, types, brands, years } = useMemo(() => searchModels(index, directory, filters), [index, directory, filters]);
  const active = Math.min(cursor, matches.length - 1);

  useLayoutEffect(() => {
    if (!directory) return;
    if (list.current) list.current.scrollTop = scrollTop.current;
    const frame = requestAnimationFrame(() => {
      if (matchMedia("(pointer: fine)").matches) input.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [directory]);

  function filter(change: Partial<ModelFilters>) {
    setFilters({ ...filters, ...change });
    setCursor(0);
    setLimit(pageSize);
    scrollTop.current = 0;
    if (list.current) list.current.scrollTop = 0;
  }

  function switchSource(source: Product["sku"]) {
    if (directory === source) return;
    filter({ ...emptyModelFilters, search: filters.search });
    if (source) browse(source);
    else custom();
  }

  function pick(position: number) {
    if (!matches[position]) return;
    scrollTop.current = list.current?.scrollTop ?? 0;
    setCursor(position);
    choose(matches[position].model);
  }

  function navigate(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter") {
      event.preventDefault();
      pick(active);
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const next = Math.max(0, Math.min(matches.length - 1, active + (event.key === "ArrowDown" ? 1 : -1)));
    if (next >= limit) setLimit(limit + pageSize);
    setCursor(next);
    requestAnimationFrame(() => list.current?.children[next]?.scrollIntoView({ block: "nearest" }));
  }

  if (!directory && product.sku) return null;
  return <>
    <div className="work-tabs purchase-sources" role="group" aria-label="型号来源">
      {(["内置型号", "手工 SKU", undefined] as const).map(source =>
        <button type="button" key={source ?? "自定义"} aria-pressed={directory === source}
          onClick={() => switchSource(source)}>{source ?? "自定义"}</button>)}
    </div>
    {directory && <div className="model-browser">
      <div className="purchase-find">
        <div className="lookup-field"><Search size={17} aria-hidden />
          <input ref={input} role="combobox" aria-label="查找型号" aria-autocomplete="list" aria-expanded aria-controls={id}
            aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined} autoComplete="off"
            placeholder="搜索品牌、型号、年份或配置" value={filters.search}
            onChange={event => filter({ search: event.target.value })} onKeyDown={navigate} />
          {filters.search && <button type="button" className="icon-button search-clear" aria-label="清空型号搜索"
            onClick={() => { filter({ search: "" }); input.current?.focus(); }}><X size={16} /></button>}
        </div>
        {directory === "手工 SKU" && <button type="button" className="work-tool" onClick={create}><Plus size={14} />新增手工 SKU</button>}
      </div>
      <div className="model-filters">
        <Choice label="筛选品类" placeholder="全部品类" value={filters.type} options={["", ...types]} onChange={type => filter({ type })} />
        <Choice label="筛选品牌" placeholder="全部品牌" value={filters.brand} options={["", ...brands]} onChange={brand => filter({ brand })} />
        <Choice label="筛选年份" placeholder="全部年份" value={filters.year} options={["", ...years]} onChange={year => filter({ year })} />
        {(filters.type || filters.brand || filters.year) && <button type="button" aria-label="重置筛选" title="重置筛选"
          onClick={() => filter({ type: "", brand: "", year: "" })}><RotateCcw size={14} aria-hidden /><span>重置筛选</span></button>}
        <span role="status">{matches.length.toLocaleString("zh-CN")} 款</span>
      </div>
      <div className="model-list" ref={list} id={id} role="listbox" aria-label={`${directory}搜索结果`}
        onScroll={({ currentTarget }) => {
          if (limit < matches.length && currentTarget.scrollHeight - currentTarget.scrollTop - currentTarget.clientHeight < 200) {
            setLimit(limit + pageSize);
          }
        }}>
        {matches.slice(0, limit).map(({ model, used, hint }, position) => {
          const selected = product.sku === directory && model.id === product.catalogId;
          return <div role="option" key={model.id} id={`${id}-${position}`} aria-selected={selected}
            aria-posinset={position + 1} aria-setsize={matches.length} data-active={position === active}
            onPointerMove={event => { if (event.pointerType === "mouse") setCursor(position); }} onClick={() => pick(position)}>
            <span className="model-brand">{model.brand}</span>
            <span className="model-name">{model.model}
              <small>{used && <span>本单已用 </span>}{hint || model.productType}</small>
            </span>
            <span className="model-year">{model.year}</span>
            {selected ? <Check size={16} aria-hidden /> : <ChevronRight size={15} aria-hidden />}
          </div>;
        })}
      </div>
      {!matches.length && <div className="model-empty">
        <p>{filters.search || filters.type || filters.brand || filters.year ? "没有匹配的型号" : "此目录暂无型号"}</p>
        {Object.values(filters).some(Boolean) && <button type="button" onClick={() => filter(emptyModelFilters)}>清空全部条件</button>}
        {directory === "内置型号" && <button type="button" onClick={() => switchSource("手工 SKU")}>查找手工 SKU</button>}
      </div>}
    </div>}
  </>;
}
