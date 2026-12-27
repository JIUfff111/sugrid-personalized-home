export function TradeEmpty({ reset }: { reset: () => void }) {
  return <div className="work-empty" role="status">没有匹配的记录
    <button type="button" onClick={reset}>清空筛选</button>
  </div>;
}
