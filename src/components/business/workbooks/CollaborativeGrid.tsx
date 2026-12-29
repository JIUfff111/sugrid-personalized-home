import { useDeferredValue, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { Check, ChevronDown, ChevronUp, Search, X } from "lucide-react";
import { address, cellAt, columnName, limits, parseAddress, type CellLock, type Location, type Snapshot } from "@/modules/workbooks/model";
import { displayCell, displayValue, equalPoint, searchCells } from "./grid-model";
import type { useCellDraft } from "./use-cell-draft";

type Props = {
  snapshot: Snapshot; readonly: boolean; locks: CellLock[]; input: ReturnType<typeof useCellDraft>;
};

const height = 35;
const rail = 46;

function firstVisible(snapshot: Snapshot) {
  return snapshot.sheetOrder.find(id => !snapshot.sheets[id].hidden) || snapshot.sheetOrder[0];
}

function geometry(sheet: Snapshot["sheets"][string]) {
  const rows: number[] = [];
  const columns: { col: number; width: number; left: number }[] = [];
  let width = rail;
  for (let row = 0; row < sheet.rowCount!; row++) {
    if (!sheet.rowData?.[row]?.hd) rows.push(row);
  }
  for (let col = 0; col < sheet.columnCount!; col++) {
    if (sheet.columnData?.[col]?.hd) continue;
    const size = Math.max(94, Math.min(420, sheet.columnData?.[col]?.w || sheet.defaultColumnWidth || 112));
    columns.push({ col, width: size, left: width });
    width += size;
  }
  return { rows, columns, width };
}

function appearance(snapshot: Snapshot, point: Location): CSSProperties {
  const cell = cellAt(snapshot, point);
  const s = typeof cell?.s === "string" ? snapshot.styles?.[cell.s] : cell?.s;
  const align = s?.ht === 2 ? "center" : s?.ht === 1 ? "left" : s?.ht === 3 || typeof cell?.v === "number" ? "right" : "left";
  return { textAlign: align, color: s?.cl?.rgb || undefined, backgroundColor: s?.bg?.rgb || undefined,
    fontWeight: s?.bl ? 600 : undefined, fontStyle: s?.it ? "italic" : undefined,
    textDecoration: s?.st?.s ? "line-through" : s?.ul?.s ? "underline" : undefined };
}

export function CollaborativeGrid({ snapshot, input, readonly, locks }: Props) {
  const [selected, setSelected] = useState<Location>(() => ({ sheetId: firstVisible(snapshot), row: 0, col: 0 }));
  const [position, setPosition] = useState({ top: 0, left: 0, width: 900, height: 450 });
  const [jump, setJump] = useState("");
  const [message, setMessage] = useState("");
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState("");
  const [hit, setHit] = useState(-1);
  const deferred = useDeferredValue(query);
  const results = useMemo(() => searchCells(snapshot, deferred), [snapshot, deferred]);
  const viewport = useRef<HTMLDivElement>(null);
  const focus = useRef(false);
  const active = input.draft?.point ?? selected;
  const point = snapshot.sheets[active.sheetId] ? active : { sheetId: firstVisible(snapshot), row: 0, col: 0 };
  const sheet = snapshot.sheets[point.sheetId];
  const { rowCount, columnCount, rowData, columnData, defaultColumnWidth } = sheet;
  const grid = useMemo(() => geometry({ rowCount, columnCount, rowData, columnData, defaultColumnWidth }),
    [rowCount, columnCount, rowData, columnData, defaultColumnWidth]);
  const start = Math.max(0, Math.floor(position.top / height) - 4);
  const rows = grid.rows.slice(start, start + Math.ceil(position.height / height) + 9);
  const columns = grid.columns.filter(box => box.left + box.width > position.left - 260 && box.left < position.left + position.width + 260);
  const busy = input.saving || input.retrying;
  const occupied = new Map(locks.filter(lock => !lock.mine && lock.sheetId === point.sheetId).map(lock => [address(lock), lock.editorName]));
  const local = input.draft?.text ?? displayValue(snapshot, point, true);

  useLayoutEffect(() => {
    const element = viewport.current!;
    let handle = 0;
    const measure = () => {
      cancelAnimationFrame(handle);
      handle = requestAnimationFrame(() => setPosition({ top: element.scrollTop, left: element.scrollLeft,
        width: element.clientWidth, height: element.clientHeight }));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    element.addEventListener("scroll", measure, { passive: true });
    measure();
    return () => { observer.disconnect(); element.removeEventListener("scroll", measure); cancelAnimationFrame(handle); };
  }, []);

  useLayoutEffect(() => {
    if (!focus.current || !viewport.current) return;
    const view = viewport.current;
    const index = grid.rows.indexOf(selected.row);
    const column = grid.columns.find(item => item.col === selected.col);
    if (index < 0 || !column) { focus.current = false; return; }
    const top = index * height;
    if (view.scrollTop > top || top + height * 2 > view.scrollTop + view.clientHeight) view.scrollTop = Math.max(0, top - height * 2);
    if (column.left < view.scrollLeft + rail || column.left + column.width > view.scrollLeft + view.clientWidth) {
      view.scrollLeft = Math.max(0, column.left - rail);
    }
    const cell = view.querySelector<HTMLInputElement>('input[aria-label="' + address(selected) + '"]');
    if (cell) {
      focus.current = false;
      cell.focus({ preventScroll: true });
      cell.select();
    }
  }, [selected, grid, position]);

  async function move(target: Location, focusField = true) {
    if (input.draft && !equalPoint(input.draft.point, target) && !await input.save()) return;
    const destination = snapshot.sheets[target.sheetId];
    if (!destination || target.row >= destination.rowCount! || target.col >= destination.columnCount! ||
      destination.rowData?.[target.row]?.hd || destination.columnData?.[target.col]?.hd) {
      setMessage("该位置在显示范围外，请核对地址");
      return;
    }
    setMessage("");
    setJump("");
    focus.current = focusField;
    setSelected({ ...target });
  }

  function navigate(event: KeyboardEvent<HTMLInputElement>, cursor: Location) {
    if (event.nativeEvent.isComposing) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      void input.save();
      return;
    }
    if (event.key === "Escape") { input.discard(); return; }
    const arrows = !input.draft && event.key.startsWith("Arrow");
    if (!arrows && event.key !== "Enter" && event.key !== "Tab") return;
    const across = event.key === "Tab" || event.key === "ArrowLeft" || event.key === "ArrowRight";
    const step = event.shiftKey || event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
    const row = across ? cursor.row : grid.rows[grid.rows.indexOf(cursor.row) + step];
    const col = across ? grid.columns[grid.columns.findIndex(item => item.col === cursor.col) + step]?.col : cursor.col;
    if (row === undefined || col === undefined) {
      if (event.key === "Enter") { event.preventDefault(); void input.save(); }
      return;
    }
    event.preventDefault();
    void move({ sheetId: cursor.sheetId, row, col });
  }

  function find(step: number) {
    if (!results.length) return;
    const index = hit < 0 ? step > 0 ? 0 : results.length - 1 : (hit + step + results.length) % results.length;
    setHit(index);
    void move(results[index]);
  }

  return <>
    <div className="book-formula">
      <input aria-label="定位单元格" value={jump || address(point)} onFocus={event => event.currentTarget.select()}
        onChange={event => setJump(event.target.value.toUpperCase())} onBlur={() => setJump("")} onKeyDown={event => {
          if (event.key !== "Enter") return;
          const next = parseAddress(event.currentTarget.value.trim());
          if (next) void move({ ...next, sheetId: point.sheetId });
          else setMessage("请输入单元格地址，例如 B12");
        }} />
      <input aria-label="单元格内容" placeholder={readonly ? "只读" : "输入内容"} value={local} readOnly={readonly || busy || occupied.has(address(point))}
        onChange={event => input.change(point, event.target.value)} onKeyDown={event => navigate(event, point)} />
      {input.draft && <>
        <button className="icon-button" aria-label="撤销输入" title="撤销输入" disabled={input.saving} onClick={input.discard}><X size={16} /></button>
        <button className="icon-button" aria-label="保存单元格" title="保存单元格" disabled={input.saving || readonly || !!input.issue?.other}
          onClick={() => void input.save()}><Check size={17} /></button>
      </>}
      <button className="icon-button" aria-label="查找内容" aria-expanded={finding} onClick={() => setFinding(!finding)}><Search size={16} /></button>
    </div>
    {finding && <div className="book-find">
      <input aria-label="搜索全部工作表" placeholder="搜索全部工作表" value={query} onChange={event => { setQuery(event.target.value); setHit(-1); }}
        onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) find(event.shiftKey ? -1 : 1); }} />
      <span>{hit >= 0 && results[hit] ? hit + 1 + " / " : ""}{results.length} 处</span>
      <button className="icon-button" aria-label="上一处" disabled={!results.length} onClick={() => find(-1)}><ChevronUp size={16} /></button>
      <button className="icon-button" aria-label="下一处" disabled={!results.length} onClick={() => find(1)}><ChevronDown size={16} /></button>
      <button className="icon-button" aria-label="关闭查找" onClick={() => { setFinding(false); setQuery(""); }}><X size={16} /></button>
    </div>}
    {message && <p role="alert" className="book-warning">{message}</p>}
    {occupied.has(address(point)) && <p role="status" className="book-warning">{occupied.get(address(point))} 正在编辑 {address(point)}</p>}
    <div className="book-viewport" ref={viewport} role="grid" aria-label={sheet.name} aria-rowcount={sheet.rowCount} aria-colcount={sheet.columnCount}>
      <div className="book-scroll" style={{ width: grid.width, height: (grid.rows.length + 1) * height }}>
        <div className="book-head" role="row"><span className="book-axis" />
          {columns.map(({ col, width, left }) => <span key={col} role="columnheader" aria-colindex={col + 1}
            data-current={col === point.col} style={{ left, width }}>{columnName(col)}</span>)}
        </div>
        {rows.map((row, index) => <div role="row" key={row} aria-rowindex={row + 1} className="book-row" style={{ top: (start + index + 1) * height }}>
          <span role="rowheader" className="book-axis" data-current={row === point.row}>{row + 1}</span>
          {columns.map(({ col, left, width }) => {
            const cursor = { sheetId: point.sheetId, row, col };
            const label = address(cursor);
            const current = equalPoint(point, cursor);
            const owner = occupied.get(label);
            const value = current ? local : displayValue(snapshot, cursor, false);
            return <div key={col} role="gridcell" aria-colindex={col + 1} aria-selected={current} data-owned={!!owner}
              title={owner ? owner + " 正在填写" : value} style={{ left, width, ...appearance(snapshot, cursor) }}>
              <input aria-label={label} value={value} maxLength={limits.text} autoComplete="off" spellCheck={false}
                readOnly={readonly || busy || !!owner || !!input.draft && !current} tabIndex={current ? 0 : -1}
                onFocus={() => { if (!current) void move(cursor, false); }}
                onClick={() => { if (!current && !input.draft) setSelected(cursor); }}
                onKeyDown={event => navigate(event, cursor)} onChange={event => input.change(cursor, event.target.value)} />
            </div>;
          })}
        </div>)}
      </div>
    </div>
    <div className="book-tabs" role="tablist" aria-label="工作表">
      {snapshot.sheetOrder.filter(key => !snapshot.sheets[key].hidden).map(id => <button type="button" role="tab" key={id}
        aria-selected={point.sheetId === id} onClick={() => { if (id !== point.sheetId) void move({ sheetId: id, row: 0, col: 0 }); }}>
        {snapshot.sheets[id].name}</button>)}
    </div>
    {input.issue && <div className="book-warning" role="alert">
      <span>{input.issue.message}{input.issue.other && " · 最新内容「" + (displayCell(input.issue.other.cell) || "空白") + "」"}</span>
      <button className="work-tool" disabled={input.saving} onClick={input.discard}>放弃本次输入</button>
      {!input.issue.structure && !readonly && <button className="desk-secondary" disabled={input.saving} onClick={() => void input.save(true)}>
        {input.issue.other ? "确认写入我的内容" : input.retrying ? "重试原请求" : "重新取得编辑权并保存"}</button>}
    </div>}
  </>;
}
