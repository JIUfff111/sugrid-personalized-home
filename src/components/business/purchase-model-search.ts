import type { CatalogModel } from "./purchase-entry";
import type { PurchaseLine } from "./purchase-model";

export const emptyModelFilters = { search: "", type: "", brand: "", year: "" };
export type ModelFilters = typeof emptyModelFilters;

function normalize(value: string) {
  return value.normalize("NFKC").toLowerCase().replaceAll("红米", "redmi").replace(/[\s‐‑–-]/g, "");
}

export function indexModels(models: CatalogModel[], rows: PurchaseLine[]) {
  const used = new Set(rows.map(row => `${row.sku}:${row.catalogId}`));
  return models.map(model => {
    const source = model.source === "builtin" ? "内置型号" : "手工 SKU";
    const specs = [...model.cpuOptions, ...model.gpuOptions, ...model.storageOptions,
      ...model.ramOptions, ...model.screenOptions, ...model.colorOptions];
    const names = [model.model, model.brand + model.model, model.productType, String(model.year ?? "")];
    return {
      model, source, used: used.has(`${source}:${model.id}`),
      names: names.map(normalize),
      specs: specs.map(value => ({ value, key: normalize(value) })),
    };
  });
}

export function searchModels(index: ReturnType<typeof indexModels>, source: PurchaseLine["sku"], filters: ModelFilters) {
  const { type, brand, year, search } = filters;
  const words = search.trim().split(/\s+/).map(normalize).filter(Boolean);
  const phrase = words.join("");
  const types = new Set<string>();
  const brands = new Set<string>();
  const years = new Set<string>();
  const matches = [];
  for (const entry of index) {
    if (entry.source !== source) continue;
    const { model, names, specs, used } = entry;
    const specTerms = words.filter(word => !names.some(name => name.includes(word)));
    // A short series name like "G" should not match every size ending in GB.
    if (specTerms.some(word => /^[a-z0-9]$/.test(word))) continue;
    const matched = specTerms.map(word => specs.find(spec => spec.key.includes(word))?.value);
    if (matched.includes(undefined)) continue;

    // Each menu shows the choices available under the other two filters.
    const typeMatch = !type || model.productType === type;
    const brandMatch = !brand || model.brand === brand;
    const yearMatch = !year || String(model.year) === year;
    if (brandMatch && yearMatch) types.add(model.productType);
    if (typeMatch && yearMatch) brands.add(model.brand);
    if (typeMatch && brandMatch && model.year) years.add(String(model.year));
    if (!typeMatch || !brandMatch || !yearMatch) continue;

    const exact = phrase && (names[0] === phrase || names[1] === phrase);
    const rank = exact ? 0 : 1 + specTerms.length;
    const options = model.productType === "手机" ? model.storageOptions : model.cpuOptions;
    const sample = options.slice(0, 2).join(" / ") + (options.length > 2 ? ` 等 ${options.length} 种` : "");
    const hint = matched.length ? [...new Set(matched)].join(" · ") : sample;
    matches.push({ model, used, rank, hint });
  }
  matches.sort((a, b) => a.rank - b.rank || Number(b.used) - Number(a.used));
  return {
    matches, types: [...types], brands: [...brands], years: [...years].sort().reverse(),
  };
}
