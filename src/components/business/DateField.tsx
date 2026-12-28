import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { beijingDate } from "./business-time";

type DateFieldProps = {
  label: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
};

const weeks = ["一", "二", "三", "四", "五", "六", "日"];
const pad = (n: number) => String(n).padStart(2, "0");

export function DateField({ label, name, value, defaultValue = "", onChange }: DateFieldProps) {
  const [local, setLocal] = useState(defaultValue);
  const selected = value ?? local;
  const [month, setMonth] = useState<Date>();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const popup = useRef<HTMLSpanElement>(null);
  const open = !!month;
  const today = beijingDate();

  useLayoutEffect(() => {
    if (!open) return;
    const panel = popup.current!;
    const field = input.current!;
    function place() {
      const rect = field.getBoundingClientRect();
      const top = rect.bottom + panel.offsetHeight + 14 < innerHeight ? rect.bottom + 6 : rect.top - panel.offsetHeight - 6;
      panel.style.left = `${Math.max(8, Math.min(innerWidth - panel.offsetWidth - 8, rect.left))}px`;
      panel.style.top = `${Math.max(8, top)}px`;
    }
    function dismiss(event: Event) {
      if (event.target instanceof Node && !field.parentElement?.contains(event.target)) setMonth(undefined);
    }
    panel.showPopover();
    place();
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    document.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", place);
    return () => {
      if (panel.matches(":popover-open")) panel.hidePopover();
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", place);
    };
  }, [open]);

  function change(text: string) {
    setLocal(text);
    onChange?.(text);
  }
  function pick(text: string) {
    change(text);
    if (text !== selected) input.current?.dispatchEvent(new Event("input", { bubbles: true }));
    setMonth(undefined);
    input.current?.focus({ preventScroll: true });
  }
  function toggle() {
    const date = /^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(selected) ? selected : today;
    setMonth(open ? undefined : new Date(`${date.slice(0, 7)}-01T12:00:00`));
  }
  const year = month?.getFullYear() ?? 0;
  const index = month?.getMonth() ?? 0;
  const start = month ? (month.getDay() + 6) % 7 : 0;
  const days = new Date(year, index + 1, 0).getDate();

  return <span className="date-field" onKeyDown={event => {
    if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      setMonth(undefined);
      input.current?.focus();
    }
  }}>
    <input ref={input} name={name} value={selected} aria-label={label} placeholder="YYYY-MM-DD" maxLength={10}
      onChange={event => change(event.target.value)} onKeyDown={event => {
        if (event.key === "ArrowDown" && !open) { event.preventDefault(); toggle(); }
      }} />
    <button type="button" aria-label={`选择${label}`} aria-expanded={open} aria-controls={id} onClick={toggle}><CalendarDays size={16} /></button>
    <span className="date-popup" id={id} ref={popup} popover="manual" role="group" aria-label={`${label}日历`}>
      {open && <>
        <span className="date-head">
          <button type="button" aria-label="上个月" onClick={() => setMonth(new Date(year, index - 1, 1))}><ChevronLeft size={16} /></button>
          <strong aria-live="polite">{year} 年 {index + 1} 月</strong>
          <button type="button" aria-label="下个月" onClick={() => setMonth(new Date(year, index + 1, 1))}><ChevronRight size={16} /></button>
        </span>
        <span className="date-grid">
          {weeks.map(weekday => <small key={weekday}>{weekday}</small>)}
          {Array.from({ length: days }, (_, offset) => {
            const date = `${year}-${pad(index + 1)}-${pad(offset + 1)}`;
            return <button type="button" key={date} style={offset ? undefined : { gridColumnStart: start + 1 }}
              aria-label={date} aria-pressed={selected === date} aria-current={date === today ? "date" : undefined}
              onClick={() => pick(date)}>{offset + 1}</button>;
          })}
        </span>
        <span className="date-foot"><button type="button" onClick={() => pick("")}>清除日期</button><button type="button" onClick={() => pick(today)}>今天</button></span>
      </>}
    </span>
  </span>;
}
