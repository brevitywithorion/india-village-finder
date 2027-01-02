import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const root = new URL("../../", import.meta.url);
const app = readFileSync(new URL("scraper/web_template/app.js", root), "utf8");
const states = ["andhra_pradesh", "telangana", "karnataka", "tamil_nadu", "kerala", "maharashtra"];

function sourceOf(name) {
  const start = app.indexOf("  function " + name + "(");
  assert.ok(start >= 0, name + " exists");
  const end = app.indexOf("\n  }\n", start);
  assert.ok(end > start);
  return app.slice(start, end + 4);
}

// Evaluate the subset of MapLibre expressions used by the boundary filters.
function evaluate(expr, props) {
  if (!Array.isArray(expr)) return expr;
  const [op, ...args] = expr;
  if (op === "get") return props[args[0]];
  if (op === "literal") return args[0];
  const v = args.map((a) => evaluate(a, props));
  if (op === "==") return v[0] === v[1];
  if (op === "all") return v.every(Boolean);
  if (op === "any") return v.some(Boolean);
  if (op === "!") return !v[0];
  if (op === "in") return v[1].includes(v[0]);
  throw new Error("Unexpected expression: " + op);
}

function load(slug) {
  const base = new URL(slug + "/web/data/", root);
  const regions = JSON.parse(readFileSync(new URL("regions.json", base), "utf8"));
  const geo = JSON.parse(readFileSync(new URL("mandals.geojson", base), "utf8"));
  const filters = {};
  const ctx = vm.createContext({
    regions,
    CFG: { slug },
    btGL: (fn) =>
      fn({
        setLayoutProperty() {},
        setPaintProperty() {},
        setFilter(layer, filter) {
          filters[layer] = filter;
        }
      }),
    btMatchColor: () => "#000"
  });
  vm.runInContext(
    ["btDistrictMandalFilter", "btShowDistrict", "btHighlightMandal"].map(sourceOf).join("\n"),
    ctx
  );
  return { regions, geo, filters, ctx };
}

for (const slug of states) {
  test(slug + ": mandal shapes follow the current district in both map modes", () => {
    const { regions, geo, filters, ctx } = load(slug);
    const mByCode = Object.fromEntries(regions.mandals.map((m) => [m.c, m]));
    const start = app.indexOf("    var feats = (geoM.features || []).filter(");
    assert.ok(start >= 0);
    const end = app.indexOf("    });", start) + "    });".length;
    const leaflet = vm.runInContext(
      "(function (geoM, d, mByCode) {\n" + app.slice(start, end) + "\nreturn feats;\n})",
      ctx
    );

    for (const d of regions.districts) {
      const expected = geo.features
        .filter((f) => {
          const m = mByCode[f.properties.c];
          if (m) return regions.districts[m.d].c === d.c;
          return f.properties.d === d.c;
        })
        .map((f) => f.properties.c);
      const actual = leaflet(geo, d, mByCode).map((f) => f.properties.c);
      assert.deepEqual(Array.from(actual), expected, slug + " Leaflet " + d.n);

      ctx.btShowDistrict(d, []);
      for (const layer of ["bt-m-fill", "bt-m-line"]) {
        const tiled = geo.features
          .filter((f) => evaluate(filters[layer], { ...f.properties, state: slug }))
          .map((f) => f.properties.c);
        assert.deepEqual(tiled, expected, slug + " " + layer + " " + d.n);
      }
    }

    const moved = geo.features.find((f) => {
      const m = mByCode[f.properties.c];
      return m && regions.districts[m.d].c !== f.properties.d;
    });
    if (moved) {
      const m = mByCode[moved.properties.c];
      const current = regions.districts[m.d];
      assert.ok(leaflet({ features: [moved] }, current, mByCode).length === 1);
      ctx.btHighlightMandal(m);
      assert.ok(evaluate(filters["bt-m-sel"], { ...moved.properties, state: slug }));
      const old = regions.districts.find((d) => d.c === moved.properties.d);
      if (old) {
        assert.equal(leaflet({ features: [moved] }, old, mByCode).length, 0);
        ctx.btShowDistrict(old, []);
        assert.equal(evaluate(filters["bt-m-fill"], { ...moved.properties, state: slug }), false);
      }
    }
  });
}
