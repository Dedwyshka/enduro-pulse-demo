/* Supplemental, model-level facts reported by the manufacturer.
   Author-written summaries and factual specifications only; no images or copied brochure text.
   This file does not create, confirm, or publish any seller offers. */
(function (root) {
  "use strict";

  const checkedOn = "2026-12-17";
  const gaerne = "https://gaerne.com/gxj-black-blue/";
  const leatt = "https://int.leatt.com/products/knee-shin-guard-dual-axis-my27";
  const leattPro = "https://int.leatt.com/products/knee-shin-guard-dual-axis-pro-my27";
  const leattManual = "https://us.leatt.com/cdn/shop/files/UW3U4bPD7LlTv3TJdKcnVM53RWU6Nu84.pdf?v=12915929824012284435#page=1";
  // Manufacturer-authored instructions; hosted by a retailer, not by Leatt.
  const leattProManual = "https://www.revzilla.com/assets/0007/4273/Knee_and_Shin_Guard_Dual_Axis_Pro_MI_Tag_V7.pdf#page=1";
  const source = (label, url) => ({ label, url, checkedOn });
  const specs = pairs => pairs.map(([label, value]) => ({label, value}));
  const kneeChart = (sourceUrl, sourceLabel) => ({
    columns: ["Размер", "Обхват над коленом, см", "Обхват под коленом, см"],
    rows: [
      ["S/M", "33–41", "25–33"],
      ["L/XL", "41–53", "33–44"],
      ["XXL", "53–58", "44–51"],
    ],
    note: "Измеряй обхват ноги на 13 см выше и ниже колена. Если замеры попадают в разные строки или на границу двух размеров, уточни посадку на примерке.",
    sourceUrl, sourceLabel,
  });

  // ID + exact reviewed display name prevent a generation, type, or lookalike
  // (GX1, Dual Axis EVO, Dual Axis Pro, etc.) from inheriting these facts.
  const records = new Map([
    ["shop-76f9e7f508a71c18", {
      catalogName: "Мотоботы GAERNE GX-J",
      brand: "Gaerne", model: "GXJ",
      description: "Детские мотокроссовые боты. Система ATP ограничивает чрезмерное сгибание голеностопа. Две верхние пряжки регулируются по обхвату голени.",
      specs: specs([
        ["Назначение", "Детский мотокросс"],
        ["Застёжки", "Четыре сменные пряжки и верхняя липучка"],
        ["Защита", "Щиток голени из полиуретана; усиления носка и пятки"],
        ["Стандарт", "EN 13634:2017"],
        ["Производство", "Италия"],
      ]),
      source: source("Gaerne · GXJ", gaerne),
      sizeChart: {
        columns: ["EU", "US (детские)"],
        rows: [
          ["33", "1"], ["34", "2"], ["35", "2,5"], ["36", "3"], ["37", "4"],
          ["38", "5"], ["39", "5,5"], ["39,5", "6"], ["40", "6,5"], ["41", "7"],
        ],
        note: "Сетка модели GXJ по каталогу Gaerne. Не означает, что все размеры или расцветки есть у продавца.",
        sourceUrl: gaerne, sourceLabel: "Gaerne · GXJ",
      },
    }],
    ["shop-98cd8d7962d8f07a", {
      catalogName: "Наколенники Leatt Dual Axis Knee Shin Guard",
      brand: "Leatt", model: "Dual Axis",
      description: "Защита колена и голени с шарнирной жёсткой оболочкой и амортизирующей пеной 3DF. В щитке голени и корпусе предусмотрена вентиляция.",
      specs: specs([
        ["Защита", "Колено и голень"],
        ["Конструкция", "Жёсткая оболочка, двухосевой шарнир"],
        ["Стандарт", "EN 1621-1:2012, уровень 1"],
      ]),
      source: source("Leatt · Dual Axis", leatt),
      sizeChart: kneeChart(leattManual, "Leatt · руководство к Dual Axis"),
    }],
    ["shop-6b8cfe6398e1a3c9", {
      catalogName: "Наколенники Leatt Dual Axis Pro Knee Shin Guard",
      brand: "Leatt", model: "Dual Axis Pro",
      description: "Защита колена и голени с зубчатым шарниром. Прорезиненная внутренняя накладка на шарнире помогает держать контакт с мотоциклом.",
      specs: specs([
        ["Защита", "Колено и голень"],
        ["Конструкция", "Жёсткая оболочка, зубчатый шарнир"],
        ["Стандарт", "EN 1621-1:2012, уровень 1"],
        ["Вес пары по данным Leatt", "740 г"],
      ]),
      source: source("Leatt · Dual Axis Pro", leattPro),
      sizeChart: kneeChart(leattProManual, "Руководство Leatt · копия у RevZilla"),
    }],
  ]);

  const normalize = s => typeof s === "string" ? s.normalize("NFC").trim().toUpperCase() : "";
  const known = s => Boolean(s && !["-", "?", "N/A", "UNKNOWN", "НЕИЗВЕСТНО", "СМЕШАННЫЙ"].includes(s));
  function getProduct(product) {
    const record = records.get(product?.id);
    if (!record || normalize(record.brand) !== normalize(product.brand)
        || normalize(record.catalogName) !== normalize(product.name)) return null;
    return record;
  }

  // Digits retained as strings; no coercion of shop SKU to manufacturer IDs.
  function normalizeGtin(value) {
    if (typeof value !== "string") return null;
    const digits = value.trim();
    if (!/^(?:\d{8}|\d{12,14})$/.test(digits) || !/[1-9]/.test(digits)) return null;
    let sum = 0;
    for (let i = digits.length - 2, position = 0; i >= 0; i--, position++) {
      sum += Number(digits[i]) * (position % 2 === 0 ? 3 : 1);
    }
    return (10 - sum % 10) % 10 === Number(digits.at(-1)) ? digits.padStart(14, "0") : null;
  }

  function exactSize(size) {
    if (size?.exact !== true) return null;
    const scheme = normalize(size.scheme);
    const value = normalize(size.value).replace(/^(\d+),(\d+)$/, "$1.$2");
    if (["EU", "UK", "US", "US-YOUTH", "CM"].includes(scheme) && /^\d+(?:\.\d+)?$/.test(value)) {
      return scheme + ":" + Number(value);
    }
    if (scheme === "ALPHA" && /^(?:XXXS|XXS|XS|S|M|L|XL|XXL|XXXL|2XL|3XL|4XL|XS\/S|S\/M|M\/L|L\/XL|XL\/XXL|ONE-SIZE)$/.test(value)) {
      return scheme + ":" + value;
    }
    return scheme === "NONE" && value === "NOT-APPLICABLE" ? "NONE" : null;
  }

  /*
   * Input is an evidence-backed variant, not a seller title:
   * { brand, model, revision?, gtin?, mpn?, mpnScope?: "variant",
   *   size: { scheme, value, exact: true }, color, pack }
   * Canonical model, color and pack come from a verified source per shop.
   * Ingestion must validate evidence; this helper does not publish or merge.
   */
  function matchVariant(left, right) {
    if (!left || !right) return {status:"review", reason:"missing-variant"};
    const fields = ["brand", "model", "revision", "color", "pack"];
    for (const field of fields) {
      const a = normalize(left[field]), b = normalize(right[field]);
      if (known(a) && known(b) && a !== b) return {status:"different", reason:field};
      if (field !== "revision" && (!known(a) || !known(b)) || field === "revision" && known(a) !== known(b)) {
        return {status:"review", reason:field};
      }
    }
    const sizeA = exactSize(left.size), sizeB = exactSize(right.size);
    if (!sizeA || !sizeB) return {status:"review", reason:"size"};
    if (sizeA !== sizeB) return {status:"different", reason:"size"};

    const gtinA = normalizeGtin(left.gtin), gtinB = normalizeGtin(right.gtin);
    const suppliedId = value => value !== null && value !== undefined && value !== "";
    if ((suppliedId(left.gtin) && !gtinA) || (suppliedId(right.gtin) && !gtinB)) {
      return {status:"review", reason:"invalid-gtin"};
    }
    if (gtinA && gtinB && gtinA !== gtinB) return {status:"different", reason:"gtin"};
    const partA = left.mpnScope === "variant" && normalize(left.mpn);
    const partB = right.mpnScope === "variant" && normalize(right.mpn);
    if (known(partA) && known(partB) && partA !== partB) return {status:"different", reason:"mpn"};
    if (gtinA && gtinA === gtinB) return {status:"exact", by:"gtin", key:gtinA};
    if (known(partA) && partA === partB) return {status:"exact", by:"mpn", key:normalize(left.brand) + ":" + partA};
    return {status:"review", reason:"identifier"};
  }

  const api = Object.freeze({ getProduct, normalizeGtin, matchVariant });
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.ENDURO_SHOP_VERIFIED_DETAILS = api;
})(typeof window !== "undefined" ? window : null);
