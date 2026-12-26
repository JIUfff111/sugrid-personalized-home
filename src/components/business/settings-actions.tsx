import type { ReactNode } from "react";
import { ActionDialog, ReviewDialog } from "./WorkControls";

export function ActionReview({ title, children, onClose, wide }: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  return <ReviewDialog title={title} onClose={onClose} wide={wide}>
    <div className="desk-fields">{children}</div>
  </ReviewDialog>;
}

export function Preview({ title, children, onClose }: {title: string; children: ReactNode; onClose: () => void}) {
  return <ActionDialog title={title} onClose={onClose} footer={
    <button type="button" className="desk-secondary" onClick={onClose}>关闭预览</button>
  }>
    <div className="settings-review">{children}<p className="desk-note">本次仅预览操作，数据未提交。</p></div>
  </ActionDialog>;
}
