import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronDown } from "lucide-react";
import { inventoryTotal, warehouseOptions } from "./inventory-totals";

const options = ["", ...warehouseOptions];

export function WarehousePicker({ value, onChange, count = inventoryTotal }: {
  value: string; onChange: (name: string) => void; count?: (name: string) => number;
}) {
  const listId = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [active, setActive] = useState<number | null>(null);
  const expanded = active !== null;

  useEffect(() => {
    if (!expanded) return;
    function dismiss(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setActive(null);
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [expanded]);

  function choose(name: string) {
    onChange(name);
    setActive(null);
    trigger.current?.focus({ preventScroll: true });
  }

  function navigate(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.ctrlKey || event.metaKey) return;
    const index = active ?? options.indexOf(value);
    switch (event.key) {
      case "ArrowDown": setActive(Math.min(index + 1, options.length - 1)); break;
      case "ArrowUp": setActive(Math.max(index - 1, 0)); break;
      case "Home": setActive(0); break;
      case "End": setActive(options.length - 1); break;
      case "Escape": setActive(null); break;
      case "Enter":
      case " ":
        if (expanded) choose(options[index]);
        else setActive(index);
        break;
      default: return;
    }
    event.preventDefault();
  }

  return (
    <div className="scope" ref={root} onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setActive(null);
    }}>
      <button ref={trigger} type="button" role="combobox" aria-label={`选择库存仓库，${value || "全部仓库"}`}
        aria-controls={listId} aria-expanded={expanded} aria-activedescendant={expanded ? `${listId}-${active}` : undefined}
        className="scope-trigger" onKeyDown={navigate} onClick={() => setActive(expanded ? null : options.indexOf(value))}>
        {value || "全部仓库"}<ChevronDown size={15} aria-hidden="true" />
      </button>
      <ul id={listId} role="listbox" aria-label="库存仓库" className="scope-options" aria-hidden={!expanded}
        onMouseDown={event => event.preventDefault()}>
        {options.map((name, index) => (
          <li key={name} id={`${listId}-${index}`} role="option" aria-selected={name === value}
            data-active={active === index} onPointerMove={() => setActive(index)} onClick={() => choose(name)}>
            {name === value && <Check size={17} aria-hidden="true" />}
            <span>{name || "全部仓库"}</span>
            <span className="scope-count">{count(name).toLocaleString("zh-CN")} <small>台</small></span>
          </li>
        ))}
      </ul>
    </div>
  );
}
