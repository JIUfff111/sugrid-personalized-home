import { useState } from "react";
import { ActionDialog, Choice } from "./WorkControls";

type LabelItem = { sn: string; code?: string; model: string; spec?: string };

export function BatchLabels({ items, onClose }: { items: LabelItem[]; onClose: () => void }) {
  const [size, setSize] = useState("60 × 40 mm");
  return <ActionDialog wide title={`本单标签 · ${items.length} 张`} onClose={onClose} footer={<>
    <span className="desk-note">条码示意 · 仅预览</span>
    <Choice label="标签尺寸" options={["60 × 40 mm", "80 × 50 mm"]} value={size} onChange={setSize} />
    <button type="button" className="desk-secondary" onClick={onClose}>返回单据</button>
  </>}>
    <div className="settings-print-run">
      {items.map((item, index) => <figure key={index}>
        <div className="settings-paper" data-large={size === "80 × 50 mm"}>
          <div role="group" aria-label={`第 ${index + 1} 张标签`}>
            <span data-field="品牌型号">{item.model}</span><span>{item.spec}</span>
            {item.sn && <div className="settings-bars" role="img" aria-label="条码示意" />}
            <span data-field="SN / IMEI">{item.sn || "待补序列号"}</span><span>{item.code}</span>
          </div>
        </div><figcaption>{index + 1} / {items.length}</figcaption>
      </figure>)}
    </div>
  </ActionDialog>;
}
