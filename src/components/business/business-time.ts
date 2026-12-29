// Sample reports have their own fixed cutoff. New entries use the operator's Beijing business day.
const clock = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai",
  dateStyle: "short",
  timeStyle: "medium",
});

export function activityTime(value: string | null) {
  if (!value) return "未记录";
  // Legacy local timestamps already use Beijing wall time.
  if (/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value)) return value;
  const instant = Date.parse(value);
  return Number.isFinite(instant) ? clock.format(instant) : "未记录";
}

export function beijingTime() {
  return clock.format(new Date());
}

export function beijingDate() {
  return beijingTime().slice(0, 10);
}

export function validDate(value: FormDataEntryValue | null) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString().slice(0, 10) === value;
}
