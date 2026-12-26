import { useState } from "react";
import { Download, Plus, ScanSearch, Upload } from "lucide-react";
import { devices, warehouseOptions } from "../original-home/inventory-totals";
import { purchaseOrders } from "../original-home/home-entries";
import { channels, suppliers } from "./directory-data";
import { ListSearch } from "./ListTools";
import { ActionDialog, Choice } from "./WorkControls";
import { ActionReview, Preview } from "./settings-actions";

type Resource = { headers: string[]; rows: string[][]; editable?: boolean };
const resources: Record<string, Resource> = {
  库存机器: {
    headers: ["设备编号", "品牌型号", "序列号 SN", "归属仓"],
    rows: devices.map(device => [device.code, device.model, device.sn, device.warehouse]),
  },
  采购单: {
    headers: ["采购单号", "供应商", "采购日期", "采购数量"],
    rows: purchaseOrders.map(order => [order.number, order.supplier, order.date, `${order.quantity} 台`]),
  },
  仓库: { headers: ["仓库名称", "状态"], rows: warehouseOptions.map(name => [name, "已启用"]), editable: true },
  供应商: { headers: ["供应商名称", "状态"], rows: suppliers.map(name => [name, "已启用"]), editable: true },
  销售渠道: { headers: ["渠道名称", "状态"], rows: channels.map(name => [name, "已启用"]), editable: true },
  登录记录: {
    headers: ["账号", "设备", "登录时间", "登录结果"],
    rows: [["chenxiao", "Windows · Edge", "2026-12-26 14:22:08", "登录成功"], ["xuqing", "iOS · Safari", "2026-12-26 10:24:25", "登录成功"]],
  },
  数据操作记录: {
    headers: ["数据资源", "操作人", "操作时间", "操作类型"],
    rows: [["采购单", "系统管理员", "2026-12-26 09:17:20", "导出"], ["销售渠道", "系统管理员", "2026-12-25 17:02:59", "导入"]],
  },
};

function ImportPreview({ resource, close }: { resource: string; close: () => void }) {
  const [mode, setMode] = useState("仅新增");
  const [scope, setScope] = useState(resource);
  const [review, setReview] = useState(false);
  return <ActionDialog title={review ? "导入预览" : "导入数据"} onClose={close} footer={<>
    <button type="button" className="desk-secondary" onClick={() => review ? setReview(false) : close()}>{review ? "返回修改" : "取消"}</button>
    <button type="button" className="button button-primary work-action" onClick={() => review ? close() : setReview(true)}>
      {review ? "结束预览" : "预览校验"}
    </button>
  </>}>
    {review ? <div className="settings-review" role="status">
      <p>{scope} · {mode}</p>
      <dl className="desk-summary">
        <div><dt>新增</dt><dd>3 条</dd></div><div><dt>更新</dt><dd>{mode === "仅新增" ? 0 : 2} 条</dd></div>
        <div><dt>冲突</dt><dd>1 条，跳过</dd></div><div><dt>错误</dt><dd>0 条</dd></div>
      </dl>
      <p className="desk-note">以上为样例校验结果，数据未导入。</p>
    </div> : <div className="desk-fields">
      <label className="desk-wide">示例数据包<input readOnly value="溯格数据迁移包.json" /></label>
      <label>导入资源<Choice label="导入资源" options={[...Object.keys(resources), "全量数据"]} value={scope} onChange={setScope} /></label>
      <label>导入模式<Choice label="导入模式" options={["仅新增", "更新或新增"]} value={mode} onChange={setMode} /></label>
    </div>}
  </ActionDialog>;
}

export function DataManager() {
  const [resource, setResource] = useState("库存机器");
  const [query, setQuery] = useState("");
  const [action, setAction] = useState<{ title: string; row?: string[] }>();
  const { headers, rows, editable } = resources[resource];
  const results = rows.filter(row => row.some(cell => cell.toLowerCase().includes(query.trim().toLowerCase())));
  const close = () => setAction(undefined);
  return <>
    <div className="work-toolbar settings-bar">
      <h2>数据资源 <small>内置系统管理员</small></h2>
      <div className="desk-actions">
        <button type="button" className="work-tool" onClick={() => setAction({ title: "冲突排查" })}><ScanSearch size={16} />冲突排查</button>
        <button type="button" className="desk-secondary" onClick={() => setAction({ title: "导入数据" })}><Upload size={16} />导入</button>
        <button type="button" className="button button-primary work-action" onClick={() => setAction({ title: "导出数据" })}><Download size={16} />导出</button>
      </div>
    </div>
    <div className="settings-resources">
      <div role="group" className="settings-sources" aria-label="选择数据资源">
        {Object.entries(resources).map(([name, data]) => <button key={name} type="button" aria-pressed={name === resource}
          onClick={() => { setResource(name); setQuery(""); }}>{name}<span>{data.rows.length}</span></button>)}
      </div>
      <div>
        <div className="work-toolbar">
          <strong>{resource}</strong>
          <ListSearch value={query} change={setQuery} placeholder={`搜索${resource}`} />
          {editable && <button className="work-tool" type="button" onClick={() => setAction({ title: "新增" })}><Plus size={15} />新增</button>}
        </div>
        <table className="work-table settings-data-table">
          <thead><tr>{headers.map(key => <th key={key}>{key}</th>)}<th>操作</th></tr></thead>
          <tbody>{results.map(row => <tr key={row[0]}>
            <td>{row[0]}<small className="narrow-value">{row.slice(1).join("　")}</small></td>
            {row.slice(1).map((value, index) => <td key={headers[index + 1]}>{value}</td>)}
            <td><div className="desk-actions">
              <button className="work-tool" type="button" onClick={() => setAction({ title: editable ? "编辑" : "记录详情", row })}>{editable ? "编辑" : "查看"}</button>
              {editable && <button className="work-tool" type="button" onClick={() => setAction({ title: "删除前核对", row })}>删除</button>}
            </div></td>
          </tr>)}</tbody>
        </table>
        {!results.length && <p role="status" className="work-empty">没有匹配记录<button type="button" onClick={() => setQuery("")}>清空筛选</button></p>}
      </div>
    </div>
    {action?.title === "导入数据" && <ImportPreview resource={resource} close={close} />}
    {action?.title === "导出数据" && <ActionReview title={action.title} onClose={close}>
      <label className="desk-wide">导出范围<Choice label="导出范围" options={[resource, "全量数据"]} defaultValue={resource} name="导出范围" /></label>
      <label className="desk-wide">格式<input readOnly name="文件格式" value="JSON 数据包" /></label>
    </ActionReview>}
    {action?.title === "冲突排查" && <ActionReview title={action.title} onClose={close}>
      <label className="desk-wide">序列号 SN<input name="序列号 SN" defaultValue={devices[0].sn} /></label>
    </ActionReview>}
    {(action?.title === "编辑" || action?.title === "新增") && <ActionReview title={`${action.title}${resource}`} onClose={close}>
      <label>{headers[0]}<input name={headers[0]} defaultValue={action.row?.[0]} placeholder={`输入${headers[0]}`} /></label>
      <label>状态<Choice label="状态" name="状态" options={["已启用", "已停用"]} defaultValue={action.row?.[1] || "已启用"} /></label>
    </ActionReview>}
    {(action?.title === "记录详情" || action?.title === "删除前核对") && <Preview title={action.title} onClose={close}>
      <dl className="desk-summary">{action.row?.map((value, index) => <div key={headers[index]}><dt>{headers[index]}</dt><dd>{value}</dd></div>)}</dl>
      {action.title === "删除前核对" && <p>涉及 1 条{resource}记录，需先核查关联业务。</p>}
    </Preview>}
  </>;
}
