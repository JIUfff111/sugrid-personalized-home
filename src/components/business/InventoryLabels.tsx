"use client";

import { ChevronLeft, ChevronRight, Printer } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { requestData, RequestError } from "@/lib/workspace-api";
import { barPath, fontFamily, labelText, pixelsPerMm } from "@/modules/labels/layout";
import type { LabelBatch, LabelItem } from "@/modules/labels/read";
import type { LabelTemplate } from "@/modules/labels/templates";
import { ActionDialog, Choice } from "./WorkControls";
import styles from "./InventoryLabels.module.css";

type Props = { ids: string[]; templateId?: string; autoPrint?: boolean; onClose: () => void };
type Measure = (text: string, fontSize: number) => number;
type Prepared = { batch: LabelBatch; measure: Measure };
const pageSize = 6;

export function Tag({ item, template, measure }: { item: LabelItem; template: LabelTemplate; measure: Measure }) {
  const width = template.width * pixelsPerMm;
  const height = template.height * pixelsPerMm;
  const blocks = labelText(item, template, measure);
  return <svg className={styles.tag} width={`${template.width}mm`} height={`${template.height}mm`} viewBox={`0 0 ${width} ${height}`}
    role="img" aria-label={[item.values.product, item.values.sn, item.values.itemNumber].filter(Boolean).join(" · ") || "设备标签"}>
    <rect width={width} height={height} fill="white" />
    {blocks.map(block => <text key={block.key} fontFamily={fontFamily} fontSize={block.size} textAnchor={block.anchor} fill="#111111">
      {block.lines.map((line, index) => <tspan key={index} x={block.x} y={block.y + block.size * (1 + index * 1.2)}>{line}</tspan>)}
    </text>)}
    {template.elements.map((shape, index) => {
      const x = width * shape.x / 100;
      const y = height * shape.y / 100;
      const w = width * shape.width / 100;
      const h = height * shape.height / 100;
      if (shape.type === "line") return <line key={index} x1={x} x2={x + w} y1={y} y2={y} stroke={shape.color}
        strokeWidth={shape.thickness} strokeDasharray={shape.pattern === "dashed" ? "4 3" : shape.pattern === "dotted" ? "1 2" : undefined} />;
      const bits = item.barcodes[shape.key];
      if (!bits) return null;
      const value = item.values[shape.key]!;
      const size = Math.min(h / 3, shape.fontSize, shape.fontSize * w / Math.max(1, measure(value, shape.fontSize)));
      const barsHeight = shape.showText ? h - size * 1.4 : h;
      return <g key={index} aria-label={`条码 ${value}`}>
        <rect x={x} y={y} width={w} height={h} fill={shape.background} />
        <path fill={shape.foreground} d={barPath(bits)} shapeRendering="crispEdges"
          transform={`translate(${x} ${y}) scale(${w / (bits.length + 20)} ${barsHeight})`} />
        {shape.showText && <text x={x + w / 2} y={y + h - size * 0.2} fontFamily={fontFamily} fontSize={size}
          textAnchor="middle" fill={shape.foreground} xmlSpace="preserve">{value}</text>}
      </g>;
    })}
  </svg>;
}

function printSheet({ batch, measure }: Prepared) {
  const { template, items } = batch;
  return createPortal(<>
    <style>{`@media print {
      @page { size: ${template.width}mm ${template.height}mm; margin: 0; }
      html, body { margin: 0 !important; padding: 0 !important; width: ${template.width}mm !important;
        min-width: 0 !important; height: auto !important; min-height: 0 !important; overflow: visible !important; }
      body > :not([data-inventory-sheet]), dialog { display: none !important; }
      [data-inventory-sheet] { display: block !important; print-color-adjust: exact; }
      [data-inventory-sheet] > article { break-inside: avoid; break-after: page; }
      [data-inventory-sheet] > article:last-child { break-after: auto; }
    }`}</style>
    <div data-inventory-sheet="" style={{ display: "none" }} aria-hidden="true">
      {items.map(item => <article key={item.id}><Tag item={item} template={template} measure={measure} /></article>)}
    </div>
  </>, document.body);
}

export async function labelMeasure(items: LabelItem[]): Promise<Measure> {
  await document.fonts.load(`12px ${fontFamily}`, items.map(item => Object.values(item.values).join("")).join(""));
  await document.fonts.ready;
  const context = document.createElement("canvas").getContext("2d");
  if (!context) throw new Error("无法计算标签文字尺寸，请重试");
  const measure: Measure = (text, fontSize) => {
    context.font = `${fontSize}px ${fontFamily}`;
    return context.measureText(text).width;
  };
  return measure;
}

async function prepare(body: string, signal: AbortSignal): Promise<Prepared> {
  const batch = await requestData<LabelBatch>("/api/inventory/labels", {
    method: "POST", body, signal, headers: { "Content-Type": "application/json" },
  });
  return { batch, measure: await labelMeasure(batch.items) };
}

function alternatives(error: unknown): LabelBatch["options"] {
  const details = error instanceof RequestError ? error.details : undefined;
  if (!details || typeof details !== "object" || !("templates" in details) || !Array.isArray(details.templates)) return [];
  return details.templates;
}

function LabelDialog({ ids, templateId, autoPrint, onClose }: Props) {
  const [chosen, setChosen] = useState(templateId);
  const [revision, setRevision] = useState(0);
  const [ready, setReady] = useState<Prepared>();
  const [page, setPage] = useState(0);
  const [printing, setPrinting] = useState(false);
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [choices, setChoices] = useState<LabelBatch["options"]>([]);
  const job = useRef<AbortController | null>(null);
  const initialPrint = useRef(autoPrint);
  const body = JSON.stringify({ ids, templateId: chosen });
  const batch = ready?.batch;
  const pages = batch ? Math.ceil(batch.items.length / pageSize) : 0;

  useEffect(() => {
    const controller = new AbortController();
    // React can rehearse effect setup and cleanup synchronously. A real work
    // page that is parked after mount must resume in manual print mode.
    let mounted = false;
    queueMicrotask(() => { mounted = true; });
    if (document.hidden) initialPrint.current = false;
    const timeout = window.setTimeout(() => {
      initialPrint.current = false;
      controller.abort();
      setReady(undefined);
      setError("标签准备超时，请重新读取");
    }, 10_000);
    prepare(body, controller.signal).then(next => {
      if (!controller.signal.aborted) {
        setReady(next);
        setError("");
      }
    }).catch(reason => {
      if (!controller.signal.aborted) {
        initialPrint.current = false;
        setReady(undefined);
        setError(reason instanceof Error ? reason.message : "标签读取失败");
        setChoices(alternatives(reason));
      }
    }).finally(() => window.clearTimeout(timeout));
    function pause() {
      if (document.hidden) {
        initialPrint.current = false;
        job.current?.abort();
      }
    }
    document.addEventListener("visibilitychange", pause);
    return () => {
      if (mounted) initialPrint.current = false;
      document.removeEventListener("visibilitychange", pause);
      window.clearTimeout(timeout);
      controller.abort();
      job.current?.abort();
    };
  }, [body, revision]);

  function reload(id?: string) {
    initialPrint.current = false;
    setChosen(id);
    setPage(0);
    setReady(undefined);
    setMessage("");
    setError("");
    setChoices([]);
    setRevision(value => value + 1);
  }

  const print = useCallback(async () => {
    if (!ready || job.current) return;
    initialPrint.current = false;
    const controller = new AbortController();
    job.current = controller;
    setChecking(true);
    setMessage("");
    setError("");
    let timedOut = false;
    const timeout = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 10_000);
    const stopped = new Promise<never>((_, reject) => {
      controller.signal.addEventListener("abort", () => reject(new Error("打印已暂停")), { once: true });
    });
    try {
      const current = await Promise.race([prepare(body, controller.signal), stopped]);
      if (controller.signal.aborted || document.hidden) throw new Error("打印已暂停");
      if (JSON.stringify(current.batch) !== JSON.stringify(ready.batch)) {
        setReady(current);
        setMessage("标签内容已更新，请核对后重新打印");
        return;
      }
      flushSync(() => setPrinting(true));
      const rendered = new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      await Promise.race([rendered, stopped]);
      if (controller.signal.aborted || document.hidden) throw new Error("打印已暂停");
      const count = document.querySelectorAll("[data-inventory-sheet] > article > svg").length;
      if (count !== current.batch.items.length) throw new Error("标签准备不完整，请重试");
      window.clearTimeout(timeout);
      try { window.print(); } catch { throw new Error("无法打开浏览器打印，请重试"); }
      setMessage("已发起浏览器打印，请核对打印机出纸情况");
    } catch (reason) {
      setReady(undefined);
      setChoices(alternatives(reason));
      if (timedOut) setError("打印准备超时，请重试");
      else if (controller.signal.aborted) setError("打印已暂停，请重新读取标签");
      else setError(reason instanceof Error ? reason.message : "无法打开浏览器打印，请重试");
    } finally {
      window.clearTimeout(timeout);
      setPrinting(false);
      setChecking(false);
      job.current = null;
    }
  }, [ready, body]);

  useEffect(() => {
    if (!ready || !initialPrint.current || document.hidden) return;
    const frame = requestAnimationFrame(() => {
      if (initialPrint.current && !document.hidden) void print();
    });
    return () => cancelAnimationFrame(frame);
  }, [ready, print]);

  function close() {
    initialPrint.current = false;
    job.current?.abort();
    onClose();
  }
  return <ActionDialog title="库存标签" onClose={close} wide footer={<>
    <button type="button" className="desk-secondary" onClick={close}>关闭</button>
    {batch && <button type="button" className="button button-primary work-action" onClick={print} disabled={checking}>
      <Printer size={16} />{checking ? "正在准备打印…" : `打印 ${batch.items.length} 张`}
    </button>}
  </>}>
    {!batch && !error && <p role="status">正在核对设备和标签模板…</p>}
    {error && choices.length > 0 && <div className={styles.controls}>
      <Choice label="标签模板" placeholder="更换标签模板" value="" options={choices.map(option => option.name)}
        onChange={name => reload(choices.find(option => option.name === name)?.id)} />
    </div>}
    {error && <div className="work-empty" role="alert">{error}
      <button type="button" onClick={() => reload(chosen)}>重新读取</button>
      {chosen && <button type="button" onClick={() => reload()}>使用默认模板</button>}
    </div>}
    {ready && batch && <>
      <div className={styles.controls}>
        <Choice label="标签模板" value={batch.template.name} options={batch.options.map(option => option.name)} disabled={checking}
          onChange={name => reload(batch.options.find(option => option.name === name)?.id)} />
        <span>{batch.template.width} × {batch.template.height} mm · 共 {batch.items.length} 张</span>
      </div>
      <div className={styles.preview}>
        {batch.items.slice(page * pageSize, (page + 1) * pageSize).map(item =>
          <Tag key={item.id} item={item} template={batch.template} measure={ready.measure} />)}
      </div>
      {pages > 1 && <nav className="stock-pages" aria-label="标签预览分页">
        <button type="button" className="icon-button" aria-label="上一页" disabled={!page} onClick={() => setPage(page - 1)}><ChevronLeft size={16} /></button>
        <span>{page + 1} / {pages}</span>
        <button type="button" className="icon-button" aria-label="下一页" disabled={page + 1 === pages} onClick={() => setPage(page + 1)}><ChevronRight size={16} /></button>
      </nav>}
      <p className="desk-note" role="status">{message || "打印时请选择对应纸张，缩放 100%，边距设为无，关闭页眉和页脚。"}</p>
      {printing && printSheet(ready)}
    </>}
  </ActionDialog>;
}

export function InventoryLabels(props: Props) {
  return <LabelDialog key={JSON.stringify([props.ids, props.templateId, props.autoPrint])} {...props} />;
}
