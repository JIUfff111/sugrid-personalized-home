import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, ArrowRight, Plus, X } from "lucide-react";
import { useRef, useState } from "react";
import { entryHref } from "../original-home/home-entries";
import { warehouseOptions } from "../original-home/inventory-totals";
import { channels } from "./register-samples";

function DraftField({
  label,
  name,
  placeholder,
  review,
  values,
  initialValue = "",
  inputMode,
}: {
  label: string;
  name: string;
  placeholder: string;
  review: boolean;
  values: Record<string, string>;
  initialValue?: string;
  inputMode?: "decimal";
}) {
  const value = values[name] ?? initialValue;
  return (
    <label>{label}
      {review ? <span className="document-value">{value.trim() || "未填写"}</span>
        : <input name={name} placeholder={placeholder} defaultValue={value} inputMode={inputMode} />}
    </label>
  );
}

export function DocumentForm({ entry }: { entry: "sale" | "purchase" }) {
  const params = useSearchParams();
  const sale = entry === "sale";
  const [lines, setLines] = useState([0]);
  const nextLine = useRef(1);
  const [review, setReview] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const form = useRef<HTMLFormElement>(null);
  const destination = sale ? "records" : "orders";
  const action = sale ? "销售" : "采购";

  function reviewMode(enabled: boolean) {
    if (enabled && form.current) {
      setValues(Object.fromEntries(new FormData(form.current).entries()) as Record<string, string>);
    }
    setReview(enabled);
    form.current?.scrollIntoView({ block: "start" });
  }

  return (
    <form ref={form} className="work-document" autoComplete="off" onSubmit={event => {
      event.preventDefault();
      reviewMode(!review);
    }}>
      <header>
        <h2>{review ? `核对${action}单` : `${action}信息`}</h2>
        <Link href={entryHref(destination)}><ArrowLeft size={15} />{sale ? "销售记录" : "采购订单"}</Link>
      </header>
      <fieldset disabled={review} className="document-fields">
        <DraftField label={sale ? "销售渠道" : "供应商"} name="partner"
          placeholder={sale ? "输入销售渠道" : "输入供应商名称"} review={review} values={values}
          initialValue={sale ? channels.find(name => name === params.get("channel")) : ""} />
        <DraftField label={`${action}日期`} name="date" placeholder="YYYY-MM-DD" review={review} values={values} />
        {sale ? <DraftField label="销售订单号" name="order" placeholder="输入销售单号" review={review} values={values} /> : <>
          <DraftField label="入库仓库" name="warehouse" placeholder="输入仓库名称" review={review} values={values}
            initialValue={warehouseOptions.find(name => name === params.get("warehouseId"))} />
          <DraftField label="采购人" name="buyer" placeholder="输入姓名" review={review} values={values} />
        </>}
      </fieldset>
      <header>
        <h2>设备明细 <small>{lines.length} 行</small></h2>
        {!review && <button type="button" onClick={() => setLines([...lines, nextLine.current++])}><Plus size={16} />添加设备</button>}
      </header>
      {lines.map((line, index) => (
        <fieldset key={line} className="document-fields device-fields" disabled={review} aria-label={`设备 ${index + 1}`}>
          {!sale && <DraftField label="产品类型" name={`type-${line}`} placeholder="如笔记本" review={review} values={values} />}
          <DraftField label={sale ? "设备编号" : "品牌与型号"} name={`device-${line}`}
            placeholder={sale ? "输入设备编号" : "输入品牌与型号"} review={review} values={values} />
          {!sale && <DraftField label="配置" name={`spec-${line}`} placeholder="内存、容量等" review={review} values={values} />}
          <DraftField label="序列号 SN" name={`sn-${line}`} placeholder="扫描或输入 SN" review={review} values={values} />
          <DraftField label={`${sale ? "成交价" : "采购价"}（元）`} name={`price-${line}`}
            placeholder="0.00" inputMode="decimal" review={review} values={values} />
          {lines.length > 1 && !review && <button type="button" className="icon-button" aria-label={`移除设备 ${index + 1}`}
            onClick={() => setLines(lines.filter(id => id !== line))}><X size={16} /></button>}
        </fieldset>
      ))}
      <DraftField label="备注" name="note" placeholder="选填" review={review} values={values} />
      <footer>
        <span role="status">{review ? "单据仅供核对，演示内容保留在当前页面。" : "演示单据"}</span>
        <button className="button button-primary work-action" type="submit">
          {review ? "继续编辑" : "核对单据"}<ArrowRight size={16} />
        </button>
      </footer>
    </form>
  );
}
