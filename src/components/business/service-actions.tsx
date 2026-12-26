import { useState } from "react";
import { archives, devices, warehouseOptions } from "../original-home/inventory-totals";
import { Choice, ReviewDialog } from "./WorkControls";
import { serviceTypes, type RentalMachine } from "./service-samples";

const fields = {
  新增租赁: ["客户姓名", "联系电话", "客户地址", "业务员", "经手账号", "订单来源", "起租日", "到期日", "计费方式", "收款约定", "约定收款日"],
  登记续租: ["新到期日", "本次约定租金", "押金调整额", "续租说明"],
  确认归还: ["归还日期", "归还方式", "实际接收仓库", "归还备注"],
  租赁转买断: ["买断方", "买断来源", "买断日期", "买断金额", "押金退还", "押金抵扣", "押金留存", "结算说明"],
  异常跟进: ["跟进内容"],
  登记收款: ["发生日期", "本次实收", "备注"],
  登记租金调整: ["发生日期", "租金调整额", "调整说明"],
  编辑收款约定: ["收款约定", "约定收款日", "备注"],
  新增售后: ["已售机器 SN", "售后类型", "寄回快递单号", "售后原因", "问题描述"],
  确认收件: ["机器状况", "签收备注"],
  补充机器状况: ["机器状况", "补充说明"],
  开始维修: ["交接备注"],
  记录维修进展: ["处理进展"],
  确认已归还客户: ["维修结果", "归还备注"],
  选择替换机: ["替换机 SN", "备注"],
  登记替换机发货: ["核对替换机 SN", "寄出运单号"],
  检查原机: ["检查结果", "原机去向"],
  确认退款并恢复库存: ["原渠道退款金额", "处理说明"],
  取消售后: ["取消原因"],
} as const;

export type ServiceOperation = keyof typeof fields;

const choices: Record<string, readonly string[]> = {
  订单来源: ["线下", "线上平台"],
  计费方式: ["按日计费", "按月计费", "固定租金"],
  收款约定: ["预付", "后结"],
  归还方式: ["正常归还", "维修归还", "其他"],
  实际接收仓库: warehouseOptions,
  售后类型: serviceTypes,
  "已售机器 SN": archives.filter(item => item.destination === "已售").map(item => item.sn),
  "替换机 SN": devices.map(item => item.sn),
  原机去向: ["继续暂存", "检查合格，转入正式库存"],
};

function Field({ label, initial = "" }: { label: string; initial?: string }) {
  const money = /租金|押金|金额|实收/.test(label);
  const date = /日$|日期$/.test(label);
  return <label>{label}{money && "（元）"}
    {choices[label] ? <Choice name={label} label={label} options={choices[label]}
      defaultValue={choices[label].includes(initial) ? initial : label.endsWith(" SN") ? "" : choices[label][0]} placeholder="选择设备" />
      : <input name={label} defaultValue={initial} inputMode={money ? "decimal" : undefined}
          placeholder={date ? "YYYY-MM-DD" : money ? "0.00" : `填写${label}`} />}
  </label>;
}

function NewMachines() {
  const [machines, setMachines] = useState([1]);
  return <fieldset className="desk-wide service-machines">
    <legend>租赁设备</legend>
    {machines.map((id, index) => <div key={id} className="service-line">
      <label>设备 {index + 1} SN<Choice name={`设备 ${index + 1} SN`} label={`设备 ${index + 1} SN`}
        options={devices.map(item => `${item.sn} · ${item.model}`)} placeholder="选择在库设备" /></label>
      <Field label={`租金 ${index + 1}`} /><Field label={`押金 ${index + 1}`} />
      {machines.length > 1 && <button type="button" className="desk-secondary" aria-label={`移除设备 ${index + 1}`}
        onClick={() => setMachines(machines.filter(machine => machine !== id))}>移除</button>}
    </div>)}
    <button type="button" className="desk-secondary" onClick={() => setMachines([...machines, Math.max(...machines) + 1])}>添加设备</button>
  </fieldset>;
}

export type ServiceAction = { name: ServiceOperation; subject?: string; machines?: RentalMachine[]; sn?: string };

export function ServiceActionDialog({ action, onClose }: { action: ServiceAction; onClose: () => void }) {
  const { name, subject, machines, sn } = action;
  const [source, setSource] = useState("线下");
  return <ReviewDialog title={name} onClose={onClose} wide={fields[name].length > 4} summary={<>
    {subject && <p className="service-subject">{subject}</p>}
    {name === "检查原机" && <p className="desk-note">替换机已发货。原机检查合格并记录结果后，方可转入正式库存。</p>}
    {name === "登记替换机发货" && <p className="desk-note">发货时核对替换机和寄出运单号，原机继续留在售后暂存。</p>}
    {name === "确认退款并恢复库存" && <p className="desk-note">请先核对原机 SN、验收实物，并确认原销售渠道已完成退款。</p>}
  </>}>
      <div className="desk-fields">
        {machines && (name === "租赁转买断"
          ? <label className="desk-wide">买断设备<Choice name="买断设备" label="买断设备" options={machines.map(item => item.sn)} defaultValue={machines[0].sn} /></label>
          : <fieldset className="desk-wide service-scope"><legend>本次设备</legend>
            {machines.map(item => <label key={item.sn}><input type="checkbox" className="desk-check" name="设备 SN" value={item.sn} defaultChecked />
              {item.model} · {item.sn}</label>)}
          </fieldset>)}
        {fields[name].map(label => label === "订单来源"
          ? <label key={label}>{label}<Choice name={label} label={label} value={source} onChange={setSource} options={choices[label]} /></label>
          : <Field key={label} label={label} initial={label === "已售机器 SN" ? sn : undefined} />)}
        {source === "线上平台" && <><Field label="线上平台" /><Field label="平台订单号" /></>}
        {name === "新增租赁" && <NewMachines />}
      </div>
  </ReviewDialog>;
}
