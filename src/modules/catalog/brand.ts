// Old purchases sometimes saved “小米 + Note …” even when the linked manual
// SKU explicitly said Redmi. A corrected or unrelated model must not inherit it.
function storedBrand(row: "i" | "pi") {
  return `CASE WHEN ${row}.manualSkuId IS NOT NULL AND ${row}.brand = '小米' AND EXISTS (
    SELECT 1 FROM manual_skus sku WHERE sku.id = ${row}.manualSkuId
      AND sku.productType = ${row}.productType AND sku.model = ${row}.model AND sku.year IS ${row}.year
      AND product_brand(sku.brand, sku.model) = '红米'
  ) THEN '红米' ELSE product_brand(${row}.brand, ${row}.model) END`;
}

export const inventoryBrand = storedBrand("i");
export const purchaseBrand = storedBrand("pi");
