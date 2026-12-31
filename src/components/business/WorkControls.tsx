import { Check, ChevronDown, PanelsTopLeft, X } from "lucide-react";
import { useContext, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { PageRoute } from "../original-home/page-route";
import { CopyValue } from "./CopyValue";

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
  copyNumber?: string | null;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
};

export function ActionDialog({ title, copyNumber, onClose, children, footer, wide }: DialogProps) {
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
      {copyNumber && <CopyValue iconOnly label="单号" value={copyNumber} />}
      {route && <button className="icon-button work-dialog-switch" type="button" aria-label="切换工作页" title="暂放当前操作，切换工作页"
        aria-haspopup="dialog" onClick={route.switchPage}><PanelsTopLeft size={17} /></button>}
      <button className="icon-button" type="button" aria-label="关闭" onClick={onClose}><X size={18} /></button>
    </div>
    <div className="dialog-content" onScroll={event => { top.current = event.currentTarget.scrollTop; }}
      onFocusCapture={event => { if (event.target.matches("input, textarea")) field.current = event.target; }}>{children}</div>
    {footer && <div className="desk-dialog-foot">{footer}</div>}
  </dialog>;
}
