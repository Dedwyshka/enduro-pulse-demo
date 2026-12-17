const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const {getProduct, normalizeGtin, matchVariant} = require("../assets/shop-verified-details");

const window = {};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../assets/shop-catalog.js"), "utf8"), {window});
const cards = new Map(window.ENDURO_SHOP_CATALOG.products.map(p => [p.id, p]));
const model = {
  brand:"Leatt", model:"Dual Axis", revision:"legacy",
  size:{scheme:"ALPHA", value:"XXL", exact:true},
  color:"Black", pack:"Pair", mpn:"5022141232", mpnScope:"variant",
};
const current = (id) => getProduct(cards.get(id));
test("makes verified model facts and source-backed size charts available for the three exact pilot cards", () => {
  const gxj = current("shop-76f9e7f508a71c18");
  const regular = current("shop-98cd8d7962d8f07a");
  const pro = current("shop-6b8cfe6398e1a3c9");
  assert.deepEqual(gxj.sizeChart.rows[0], ["33","1"]);
  assert.deepEqual(gxj.sizeChart.rows.at(-1), ["41","7"]);
  assert.equal(new URL(gxj.source.url).hostname, "gaerne.com");
  assert.deepEqual(regular.sizeChart.rows[2], ["XXL", "53–58", "44–51"]);
  assert.deepEqual(pro.sizeChart.rows[2], ["XXL", "53–58", "44–51"]);
  assert.notEqual(regular.sizeChart.sourceUrl, pro.sizeChart.sourceUrl);
  assert.match(pro.sizeChart.sourceLabel, /копия/);
  assert.match(pro.description, /зубчатым/);
  assert.doesNotMatch(regular.description, /зубчатым/);
  assert.equal("offers" in regular, false);
});
test("rejects wrong or ambiguous product identities rather than inheriting fitment", () => {
  const p = cards.get("shop-98cd8d7962d8f07a");
  assert.equal(getProduct({...p, name:p.name + " EVO"}), null);
  assert.equal(getProduct({...p, brand:"Unknown"}), null);
  assert.equal(getProduct({...p, id:"new-unknown"}), null);
  assert.equal(getProduct(), null);
});
test("validates the check digit before comparing canonical GTIN", () => {
  assert.equal(normalizeGtin("036000291452"), "00036000291452");
  assert.equal(normalizeGtin("0036000291452"), "00036000291452");
  assert.equal(normalizeGtin("00036000291452"), "00036000291452");
  assert.equal(normalizeGtin("96385074"), "00000096385074");
  for (const invalid of ["036000291453", "978-0-306-40615-7", "00000000", 36000291452, undefined]) {
    assert.equal(normalizeGtin(invalid), null);
  }
  assert.deepEqual(matchVariant({...model, gtin:"036000291452"}, {...model, gtin:"00036000291452"}), {
    status:"exact", by:"gtin", key:"00036000291452",
  });
});
test("uses a variant-level MPN, not a local SKU, a name, or a family part number", () => {
  assert.deepEqual(matchVariant(model, {...model, brand:" leatt "}), {
    status:"exact", by:"mpn", key:"LEATT:5022141232",
  });
  const uncertain = {...model, mpnScope:"family", sku:"same-local-sku"};
  assert.deepEqual(matchVariant(uncertain, uncertain), {status:"review", reason:"identifier"});
  assert.deepEqual(matchVariant({...model, gtin:"036000291453"}, model), {status:"review", reason:"invalid-gtin"});
  assert.deepEqual(matchVariant({...model, gtin:"036000291452"}, {...model, gtin:"96385074"}), {status:"different", reason:"gtin"});
});
test("enforces compatible generation, color, size, packaging and MPN despite matching GTIN", () => {
  const left = {...model, gtin:"036000291452"};
  for (const [field, value] of Object.entries({
    model:"Dual Axis Pro", revision:"EVO", color:"White", pack:"One", mpn:"5024060832",
    size:{scheme:"ALPHA", value:"L/XL", exact:true},
  })) assert.deepEqual(matchVariant(left, {...left, [field]:value}), {status:"different", reason:field});
  assert.deepEqual(matchVariant(left, {...left, size:{scheme:"ALPHA", value:"S/M, L/XL", exact:true}}), {status:"review", reason:"size"});
  assert.deepEqual(matchVariant(left, {...left, revision:undefined}), {status:"review", reason:"revision"});
  assert.deepEqual(matchVariant(left, {...left, size:"XXL"}), {status:"review", reason:"size"});
});
