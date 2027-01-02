// Older catalogues grouped Redmi under Xiaomi. The model is often the only
// remaining evidence, including joined names such as RedmiBook.
const redmiBrand = /^(?:红米|redmi)$/i;
const xiaomiBrand = /^(?:小米|xiaomi)$/i;
const redmiModel = /^(?:红米|redmi)/i;
const parentPrefix = /^(?:小米|xiaomi)\s*(?=红米|redmi)/i;

export function productBrand(brand: string, model: string) {
  const name = brand.trim();
  if (redmiBrand.test(name)) return "红米";
  if (xiaomiBrand.test(name)) return redmiModel.test(model.trim().replace(parentPrefix, "")) ? "红米" : "小米";
  return name;
}

type Product = { brand: string; model: string; year?: string | number | null };

export function productName({ brand, model, year }: Product) {
  const name = productBrand(brand, model);
  const title = name === "红米" ? model.trim().replace(parentPrefix, "") : model.trim();
  const branded = title.toLowerCase().startsWith(name.toLowerCase())
    || (name === "红米" && redmiModel.test(title)) || (name === "小米" && /^xiaomi/i.test(title));
  const product = branded ? title : `${name} ${title}`.trim();
  return year && !product.includes(String(year)) ? `${product} ${year}`.trim() : product;
}
