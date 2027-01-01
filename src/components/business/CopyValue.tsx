import { Check, Copy } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { copyText } from "./copy-text";
import "./copy-value.css";

type Props = {
  value?: string | null;
  label: string;
  iconOnly?: boolean;
  fallback?: string;
};

function ManualCopy({ label, value, close }: { label: string; value: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    element.querySelector("input")?.select();
    return () => element.close();
  }, []);
  return createPortal(<dialog ref={dialog} className="manual-copy" aria-label={`手动复制${label}`}
    onCancel={event => { event.stopPropagation(); close(); }}
    onClick={event => event.stopPropagation()}>
    浏览器未能自动复制，请复制下方的{label}。
    <input readOnly aria-label={label} value={value} onFocus={event => event.currentTarget.select()} />
    <button type="button" className="desk-secondary" onClick={close}>关闭</button>
  </dialog>, document.body);
}

export function CopyValue({ value, label, iconOnly, fallback = "" }: Props) {
  const [copied, setCopied] = useState<{ text: string } | null>(null);
  const [manual, setManual] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(null), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);
  if (!value?.trim()) return iconOnly ? null : fallback;
  const done = copied?.text === value;
  const Icon = done ? Check : Copy;

  async function copy(event: MouseEvent<HTMLButtonElement>, text: string) {
    event.stopPropagation();
    const trigger = event.currentTarget;
    const success = await copyText(text, trigger);
    if (!trigger.isConnected) return;
    setCopied(success ? { text } : null);
    setManual(!success);
  }

  return <>
    <button type="button" className="copy-value" data-icon-only={iconOnly} data-copied={done}
      aria-label={`复制${label} ${value}`} title={done ? "已复制" : `复制${label} · ${value}`}
      onMouseDown={event => {
        const surface = event.currentTarget.closest("dialog, .work-page");
        const active = event.currentTarget.ownerDocument.activeElement;
        if (active?.matches("input, textarea") && surface?.contains(active)) event.preventDefault();
      }}
      onClick={event => copy(event, value)}>
      {!iconOnly && <span>{value}</span>}
      <Icon size={13} strokeWidth={done ? 2.4 : 1.7} aria-hidden />
      <span role="status" className="sr-only">{done && `${label}已复制`}</span>
    </button>
    {manual && <ManualCopy label={label} value={value} close={() => setManual(false)} />}
  </>;
}

export function DeviceNumbers({ sn, code }: { sn?: string | null; code?: string | null }) {
  return <><CopyValue label="SN" value={sn} />{sn && code && " · "}<CopyValue label="设备编号" value={code} /></>;
}
