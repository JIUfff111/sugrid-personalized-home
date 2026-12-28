import { Check, ChevronDown, PanelsTopLeft, X } from "lucide-react";
import { useContext, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { PageRoute } from "../original-home/page-route";

type ChoiceProps = {
  label: string;
  options: readonly string[];
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  name?: string;
  placeholder?: string;
  disabled?: boolean;
};

export function Choice({ label, options, value, defaultValue = "", onChange, name, placeholder, disabled }: ChoiceProps) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLSpanElement>(null);
  const [local, setLocal] = useState(defaultValue);
  const [active, setActive] = useState<number | null>(null);
  const selected = value ?? local;
  const current = Math.max(0, options.indexOf(selected));
  const expanded = active !== null && !disabled && options.length > 0;

  // Put the options in the top layer so scrollable forms and dialogs can't clip them.
  useLayoutEffect(() => {
    if (!expanded) return;
    const button = trigger.current!;
    const list = menu.current!;
    function position() {
      const rect = button.getBoundingClientRect();
      const width = Math.min(innerWidth - 24, Math.max(rect.width, 178));
      const below = innerHeight - rect.bottom - 16;
      const above = rect.top - 16;
      const flip = below < Math.min(248, list.scrollHeight + 2) && above > below;
      list.style.width = `${width}px`;
      list.style.maxHeight = `${Math.min(248, flip ? above : below)}px`;
      list.style.left = `${Math.max(12, Math.min(rect.left, innerWidth - width - 12))}px`;
      list.style.top = `${flip ? rect.top - list.offsetHeight - 6 : rect.bottom + 6}px`;
    }
    function dismiss(event: Event) {
      if (event.target instanceof Node && !list.contains(event.target) && !button.contains(event.target)) setActive(null);
    }
    list.showPopover();
    position();
    window.addEventListener("resize", position);
    document.addEventListener("scroll", dismiss, true);
    document.addEventListener("pointerdown", dismiss);
    return () => {
      if (list.matches(":popover-open")) list.hidePopover();
      window.removeEventListener("resize", position);
      document.removeEventListener("scroll", dismiss, true);
      document.removeEventListener("pointerdown", dismiss);
    };
  }, [expanded]);

  useLayoutEffect(() => {
    if (expanded) menu.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [active, expanded]);

  function choose(option: string) {
    setLocal(option);
    setActive(null);
    onChange?.(option);
    if (option !== selected) trigger.current?.dispatchEvent(new Event("input", { bubbles: true }));
    trigger.current?.focus({ preventScroll: true });
  }

  function navigate(event: KeyboardEvent<HTMLButtonElement>) {
    switch (event.key) {
      case "ArrowDown": setActive(Math.min((active ?? current) + 1, options.length - 1)); break;
      case "ArrowUp": setActive(Math.max(0, (active ?? current) - 1)); break;
      case "Home": setActive(0); break;
      case "End": setActive(options.length - 1); break;
      case "Escape":
        if (!expanded) return;
        event.stopPropagation();
        setActive(null);
        break;
      case "Enter":
      case " ":
        if (expanded) choose(options[active]);
        else setActive(current);
        break;
      default: return;
    }
    event.preventDefault();
  }

  return <span className="desk-choice">
    {name && <input type="hidden" name={name} value={selected} disabled={disabled} />}
    <button ref={trigger} type="button" role="combobox" aria-label={label} aria-expanded={expanded}
      aria-controls={id} aria-activedescendant={expanded ? `${id}-${active}` : undefined}
      disabled={disabled || !options.length} onKeyDown={navigate} onBlur={() => setActive(null)}
      onClick={() => setActive(expanded ? null : current)}>
      <span>{selected || placeholder || `选择${label}`}</span><ChevronDown size={15} aria-hidden />
    </button>
    <span id={id} ref={menu} popover="manual" role="listbox" aria-label={label} className="desk-options"
      onMouseDown={event => event.preventDefault()} onClick={event => event.preventDefault()}>
      {options.map((option, index) => <span key={option} role="option" id={`${id}-${index}`}
        aria-selected={selected === option} data-active={active === index} onPointerMove={() => setActive(index)}
        onClick={() => choose(option)}>{option || placeholder}{selected === option && <Check size={16} aria-hidden />}</span>)}
    </span>
  </span>;
}

type DialogProps = {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
};

export function ActionDialog({ title, onClose, children, footer, wide }: DialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const route = useContext(PageRoute);
  const lastTitle = useRef<string>(undefined);
  const field = useRef<HTMLElement>(null);
  const top = useRef(0);
  const titleId = useId();
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  useLayoutEffect(() => {
    if (lastTitle.current !== title) {
      lastTitle.current = title;
      field.current = null;
      top.current = 0;
    }
    const focus = field.current?.isConnected ? field.current : dialog.current?.querySelector("h2");
    focus?.focus({ preventScroll: true });
    dialog.current?.querySelector(".dialog-content")?.scrollTo(0, top.current);
  }, [title]);

  return <dialog ref={dialog} className="home-dialog desk-dialog" data-wide={wide} aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="entry-heading">
      <h2 id={titleId} tabIndex={-1}>{title}</h2>
      {route && <button className="icon-button work-dialog-switch" type="button" aria-label="切换工作页" title="暂放当前操作，切换工作页"
        aria-haspopup="dialog" onClick={route.switchPage}><PanelsTopLeft size={17} /></button>}
      <button className="icon-button" type="button" aria-label="关闭" onClick={onClose}><X size={18} /></button>
    </div>
    <div className="dialog-content" onScroll={event => { top.current = event.currentTarget.scrollTop; }}
      onFocusCapture={event => { if (event.target.matches("input, textarea")) field.current = event.target; }}>{children}</div>
    {footer && <div className="desk-dialog-foot">{footer}</div>}
  </dialog>;
}

// Keep the live inputs mounted during review so corrections retain every draft field.
export function ReviewDialog({ title, children, onClose, wide, summary, onConfirm }: DialogProps & {
  summary?: ReactNode; onConfirm?: (data: FormData) => void;
}) {
  const formId = useId();
  const [preview, setPreview] = useState<FormData>();
  const [error, setError] = useState("");
  return <ActionDialog title={preview ? `核对信息 · ${title}` : title} onClose={onClose} wide={wide} footer={preview ? <>
    <button className="desk-secondary" onClick={() => setPreview(undefined)}>继续编辑</button>
    <button className="button button-primary work-action" onClick={() => {
      onConfirm?.(preview);
      onClose();
    }}>{onConfirm ? "确认演示" : "结束预览"}</button>
  </> : <>
    {error && <span className="stock-warning" role="alert">{error}</span>}
    <button type="button" className="desk-secondary" onClick={onClose}>取消</button>
    <button className="button button-primary work-action" type="submit" form={formId}>核对信息</button>
  </>}>
    {summary}
    <form autoComplete="off" noValidate id={formId} hidden={!!preview} onSubmit={event => {
      event.preventDefault();
      const controls = event.currentTarget.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input,textarea");
      const invalid = Array.from(controls).find(field => !field.validity.valid || field.required && !field.value.trim());
      if (invalid) {
        invalid.focus();
        setError(`请检查${invalid.name || "必填项"}`);
        return;
      }
      setError("");
      setPreview(new FormData(event.currentTarget));
    }}>{children}</form>
    {preview && <>
      <dl className="desk-summary">{Array.from(preview).map(([label, value], index) => <div key={`${label}-${index}`}>
        <dt>{label}</dt><dd>{String(value).trim() || "未填写"}</dd>
      </div>)}</dl>
      <p className="desk-note" role="status">{onConfirm ? "本次操作仅在预览中生效。" : "仅供核对，结束预览后将清除本次填写内容。"}</p>
    </>}
  </ActionDialog>;
}
