import { notFound } from "next/navigation";
import { entries, isWorkPage, resolveEntry } from "@/components/original-home/home-entries";
import { BusinessPage } from "@/components/business/BusinessPage";
import "../business.css";
import "../desk.css";
import "../stock.css";
import "../stock-table.css";
import "../inventory-report.css";
import "../transfer-review.css";
import "../trade.css";
import "../purchase.css";
import "../sale.css";
import "../service.css";
import "../settings.css";

async function readEntry({ params, searchParams }: PageProps<"/[...section]">) {
  const { section } = await params;
  const search = await searchParams;
  const entry = resolveEntry(`/${section.join("/")}`, {
    get(name) {
      const value = search[name];
      return (Array.isArray(value) ? value[0] : value) ?? null;
    },
  });
  if (!entry) notFound();
  return entry;
}

export async function generateMetadata(props: PageProps<"/[...section]">) {
  const entry = await readEntry(props);
  return { title: `${entries[entry].label} · 溯格 SUGRID` };
}

export default async function Page(props: PageProps<"/[...section]">) {
  const entry = await readEntry(props);
  // The shared layout owns the lifetime of the open work pages.
  if (isWorkPage(entry)) return null;
  return <BusinessPage key={entry} entry={entry} />;
}
