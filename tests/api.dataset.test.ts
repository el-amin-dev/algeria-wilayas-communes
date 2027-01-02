/**
 * `createDataset` and `formatName` (ADR-028).
 *
 * The byte half of this feature's contract — *a consumer who never calls
 * `createDataset` pays zero bytes for it* — is asserted by
 * `pnpm treeshake:proof` and by `.size-limit.js`'s `root, getWilayas only` row,
 * not here; a vitest run has no bundle to weigh. What is asserted here is the
 * half that makes those byte assertions worth making:
 *
 * - **A view is not a second dataset.** Every accessor on it is the root
 *   function itself, by reference. That is asserted with `toBe`, not `toEqual` —
 *   reference equality is the claim, because it is what rules out a wrapper free
 *   to drift from the code `tests/api.*.test.ts` covers.
 * - **A view holds no state.** Two views, and a view against the root, share one
 *   set of lazy indexes. `tests/import-purity.test.ts` proves nothing is built
 *   on import; this proves nothing is built *per view* either.
 * - **Per-call options beat view defaults, including the falsy ones.**
 *   `threshold: 0` passed per call has to mean "no floor", not "unset", or a
 *   view's floor would be impossible to turn off.
 */

import { describe, expect, it, vi } from "vitest";

import * as root from "../packages/js/src/index";
import { createDataset, formatName, getWilaya } from "../packages/js/src/index";

import type { DatasetOptions, FormatNameOptions, SearchKind } from "../packages/js/src/index";

/** ADR-006's canonical row. */
const SETIF = 19;
const COMMUNE = "19-ain-azel-ain-lahdjar";

describe("formatName", () => {
  it("prints the requested language, French by default", () => {
    const setif = getWilaya(SETIF);
    expect(setif).toBeDefined();
    expect(formatName(setif!)).toBe("Setif");
    expect(formatName(setif!, { lang: "fr" })).toBe("Setif");
    expect(formatName(setif!, { lang: "ar" })).toBe("سطيف");
    expect(formatName(setif!, { lang: "en" })).toBe("Setif");
  });

  it("reaches the dataset's one exonym", () => {
    // Wilaya 16 is the only record in 2168 whose `en` differs from its `fr`.
    expect(formatName(getWilaya(16)!, { lang: "en" })).toBe("Algiers");
    expect(formatName(getWilaya(16)!)).toBe("Alger");
  });

  it("works on every record shape that carries a name", () => {
    expect(formatName(root.getCommune(COMMUNE)!)).toBe("Ain Lahdjar");
    expect(formatName(root.getDaira("19-ain-azel")!)).toBe("Ain Azel");
    const tree = root.byWilaya(SETIF);
    expect(formatName(tree!)).toBe("Setif");
    // The literal, not `dairas[0].name.fr`: asserting the subject against
    // itself would pass for any `formatName` that returns `record.name.fr`.
    expect(formatName(tree!.dairas[0]!)).toBe("Salah Bey");
  });

  it("ignores an unusable lang, in both languages", () => {
    // `createDataset({ lang: req.query.lang })` hands in `undefined` the moment
    // the parameter is absent, and the rule everywhere in this library is that
    // an unusable option value is ignored. Python had to be taught this one --
    // bare `getattr(name, None)` raises -- so the case is pinned on both sides
    // to keep them from drifting apart again. See ADR-028.
    const w = root.getWilaya(SETIF);
    if (w !== undefined) {
      // Cast, because `exactOptionalPropertyTypes` forbids a typed caller from
      // writing `{ lang: undefined }` at all -- which is itself half the
      // answer: in TypeScript this case only reaches untyped JavaScript, while
      // in Python `lang=None` is what a typed caller writes. That asymmetry is
      // why the Python side needed the guard and this side did not.
      const loose = (o: unknown) => o as FormatNameOptions;
      expect(formatName(w, loose({ lang: undefined }))).toBe("Setif");
      expect(formatName(w, loose({ lang: "zz" }))).toBe("Setif");
      expect(formatName(w, loose({ lang: 5 }))).toBe("Setif");
      expect(createDataset(loose({ lang: undefined }) as DatasetOptions).formatName(w)).toBe(
        "Setif",
      );
      expect(
        createDataset(loose({ lang: "ar", fallback: undefined }) as DatasetOptions).formatName(w),
      ).toBe("سطيف");
    }
  });

  it("misses on an unusable lang rather than resolving it to French", () => {
    // The assertion above -- `formatName(w, { lang: 5 })` is "Setif" -- passes
    // for two different reasons, and the twin suites disagreed about which:
    // a miss that the default `fallback: "fr"` catches, or a lang coerced
    // straight to "fr". Python did the second, so the divergence was invisible
    // until `fallback` was something other than French. `name[opts?.lang ?? "fr"]`
    // substitutes French for nullish only. Pin the distinguishing case on both
    // sides, so neither language can drift back to coercion.
    const w = getWilaya(SETIF)!;
    const loose = (o: unknown) => o as FormatNameOptions;
    expect(formatName(w, loose({ lang: 5, fallback: "ar" }))).toBe("سطيف");
    expect(formatName(w, loose({ lang: undefined, fallback: "ar" }))).toBe("Setif");
    // The control, so this cannot pass by `fallback` being ignored too.
    expect(formatName(w, { lang: "en", fallback: "ar" })).toBe("Setif");
  });

  it("throws on a callable name, as the Python twin does", () => {
    // `typeof name !== "object"` is true of a function. The Python guard named
    // None and the primitives but not a callable, and returned "" for one --
    // the silent blank label this throw exists to prevent.
    expect(() => formatName({ name: () => 1 } as never)).toThrow(
      /expected a record carrying a `name`/u,
    );
  });

  it("never fires its fallback on the shipped data", () => {
    // 2168 records x 3 names, all non-empty, so the primary always wins. The
    // fallback exists for records that came back out of a consumer's database,
    // not for these.
    const blank: string[] = [];
    for (const lang of ["ar", "fr", "en"] as const) {
      for (const w of root.getWilayas()) if (formatName(w, { lang }) === "") blank.push(w.codeText);
      for (const d of root.getDairas()) if (formatName(d, { lang }) === "") blank.push(d.id);
      for (const c of root.getCommunes()) if (formatName(c, { lang }) === "") blank.push(c.id);
    }
    expect(blank).toEqual([]);
  });

  it("falls back once, then returns the empty string", () => {
    // Two steps and no further: printing a third language nobody asked for and
    // nobody nominated is worse, in a trilingual UI, than printing nothing.
    const partial = { name: { ar: "", fr: "Setif", en: "" } };
    expect(formatName(partial, { lang: "ar" })).toBe("Setif");
    expect(formatName(partial, { lang: "ar", fallback: "fr" })).toBe("Setif");
    expect(formatName(partial, { lang: "ar", fallback: "en" })).toBe("");
    expect(formatName({ name: { ar: "", fr: "", en: "" } })).toBe("");
  });

  it("treats a non-string name field exactly like an absent one", () => {
    // Reachable only from plain JavaScript, which is the whole population this
    // guard serves: `null` from a JSON column must not be rendered as "null".
    const fromJson = { name: { ar: null, fr: "Setif", en: "Setif" } } as unknown as {
      name: { ar: string; fr: string; en: string };
    };
    expect(formatName(fromJson, { lang: "ar" })).toBe("Setif");
  });

  it("throws on a record with no name object, naming the likely mistake", () => {
    // `formatName(commune.name)` instead of `formatName(commune)` type-checks
    // for nobody, reaches here from JavaScript, and answering it with "" paints
    // an empty label that no test and no reviewer sees.
    const commune = root.getCommune(COMMUNE)!;
    expect(() => formatName(commune.name as unknown as { name: never })).toThrow(TypeError);
    expect(() => formatName(commune.name as unknown as { name: never })).toThrow(
      /Did you pass `record\.name` instead of `record`\?/,
    );
    expect(() => formatName(undefined as unknown as { name: never })).toThrow(TypeError);
    expect(() => formatName(null as unknown as { name: never })).toThrow(TypeError);
    expect(() => formatName({ name: null } as unknown as { name: never })).toThrow(TypeError);
    // A `name` that is a bare string rather than a name object -- a name column
    // read back out of a database. Python raises here too, which it only does
    // because its check was written as the reading of `typeof !== "object"`
    // rather than as a None check; see ADR-028.
    expect(() => formatName({ name: "Setif" } as unknown as { name: never })).toThrow(TypeError);
  });
});

describe("createDataset — the view is the root API", () => {
  it("hands back the root accessors themselves, by reference", () => {
    // `toBe`, not `toEqual`: a wrapper would be a second code path free to
    // drift from the one tests/api.*.test.ts covers, and would cost a closure
    // per accessor per view for nothing.
    const dz = createDataset();
    expect(dz.getWilayas).toBe(root.getWilayas);
    expect(dz.getWilaya).toBe(root.getWilaya);
    expect(dz.getDairas).toBe(root.getDairas);
    expect(dz.getDaira).toBe(root.getDaira);
    expect(dz.getDairasOfWilaya).toBe(root.getDairasOfWilaya);
    expect(dz.getCommunes).toBe(root.getCommunes);
    expect(dz.getCommune).toBe(root.getCommune);
    expect(dz.getCommunesOfWilaya).toBe(root.getCommunesOfWilaya);
    expect(dz.findByPostalCode).toBe(root.findByPostalCode);
    expect(dz.findCommunesByName).toBe(root.findCommunesByName);
    expect(dz.byWilaya).toBe(root.byWilaya);
  });

  it("copies the option objects it was handed, rather than aliasing them", () => {
    // A frozen view whose behaviour a later `push` can change is not frozen in
    // any sense a caller cares about, and "a Dataset holds its resolved options
    // and no state" is this ADR's own claim. The Python twin took a
    // `tuple(include)` snapshot from the start, so aliasing here was also the
    // two languages quietly disagreeing.
    const include: SearchKind[] = ["commune"];
    const searchWeights = { commune: 1 };
    const dz = createDataset({ include, searchWeights, threshold: 0.7 });
    const before = dz.search("setif").map((r) => r.kind);

    include.push("wilaya");
    searchWeights.commune = 0;

    expect(dz.search("setif").map((r) => r.kind)).toEqual(before);
    expect(before).toEqual(["commune"]);
    // The control: a view built from the mutated array does see the change, so
    // the assertion above is about the copy and not about `include` being inert.
    expect(createDataset({ include, threshold: 0.7 }).search("setif").length).toBeGreaterThan(
      before.length,
    );
  });

  it("only search and formatName are bound, and the object is frozen", () => {
    const dz = createDataset();
    expect(dz.search).not.toBe(root.search);
    expect(dz.formatName).not.toBe(root.formatName);
    expect(Object.isFrozen(dz)).toBe(true);
    expect(Object.keys(dz).sort()).toEqual([
      "byWilaya",
      "findByPostalCode",
      "findCommunesByName",
      "formatName",
      "getCommune",
      "getCommunes",
      "getCommunesOfWilaya",
      "getDaira",
      "getDairas",
      "getDairasOfWilaya",
      "getWilaya",
      "getWilayas",
      "search",
    ]);
  });

  it("an unconfigured view answers exactly like the root", () => {
    const dz = createDataset();
    expect(dz.search("setif")).toEqual(root.search("setif"));
    expect(dz.getCommunes()).toBe(root.getCommunes());
    expect(dz.formatName(getWilaya(SETIF)!)).toBe("Setif");
  });

  it("copies nothing: two views and the root share one set of indexes", () => {
    // The cheapest possible evidence that a view is not a cache -- if it were,
    // these would be different arrays.
    const a = createDataset({ lang: "ar" });
    const b = createDataset({ lang: "fr", threshold: 0.9 });
    expect(a.getCommunes()).toBe(b.getCommunes());
    expect(a.getCommunes()).toBe(root.getCommunes());
    expect(a.byWilaya(SETIF)).toBe(b.byWilaya(SETIF));
  });
});

describe("createDataset — what it configures", () => {
  it("lang and fallback reach formatName only", () => {
    const ar = createDataset({ lang: "ar" });
    expect(ar.formatName(getWilaya(SETIF)!)).toBe("سطيف");
    // Display language is NOT the search layer: an Arabic UI still has users
    // who paste a French name out of an address.
    expect(ar.search("setif")).toEqual(root.search("setif"));
    const fallback = createDataset({ lang: "en", fallback: "ar" });
    expect(fallback.formatName({ name: { ar: "سطيف", fr: "Setif", en: "" } })).toBe("سطيف");
  });

  it("normalizer folds the query before the library's own fold", () => {
    const dz = createDataset({ normalizer: (q) => q.replace(/^commune de /iu, "") });
    expect(dz.search("commune de setif")[0]?.item.name.fr).toBe("Setif");
    // It composes IN FRONT of normalize(), so the fold still runs afterwards:
    // this normalizer does not lowercase or strip accents and does not have to.
    expect(dz.search("COMMUNE DE Béjaïa")[0]?.item.name.fr).toBe("Bejaia");
    // And the root is untouched by it.
    expect(root.search("commune de setif")).toEqual([]);
  });

  it("searchWeights and threshold are the view's defaults for boost and threshold", () => {
    const dz = createDataset({ searchWeights: { wilaya: 0.5 }, threshold: 0.6 });
    expect(dz.search("setif").map((r) => r.kind)).toEqual(["daira", "commune"]);
    expect(dz.search("setif")).toEqual(
      root.search("setif", { boost: { wilaya: 0.5 }, threshold: 0.6 }),
    );
  });

  it("include is the view's default kinds, and governs search only", () => {
    const dz = createDataset({ include: ["commune"] });
    expect(dz.search("setif").map((r) => r.kind)).toEqual(["commune"]);
    // It is not an accessor gate: answering [] for 1541 records that exist
    // would be a wrong answer, and removing the method would make the view's
    // shape depend on its options.
    expect(dz.getCommunes()).toHaveLength(1541);
    expect(dz.getDairas()).toHaveLength(558);
    expect(dz.getWilayas()).toHaveLength(69);
  });

  it("a per-call option always wins, including an inert one", () => {
    const dz = createDataset({ include: ["commune"], threshold: 0.9, searchWeights: { daira: 0 } });
    expect(dz.search("setif", { kinds: ["wilaya"] }).map((r) => r.kind)).toEqual(["wilaya"]);
    // `threshold: 0` per call must mean "no floor", not "unset" -- otherwise a
    // view's floor can never be turned off.
    expect(dz.search("ain", { threshold: 0 }).length).toBeGreaterThan(dz.search("ain").length);
    expect(dz.search("setif", { boost: {} }).map((r) => r.kind)).toEqual(["commune"]);
  });

  it("rejects a normalizer that cannot be called", () => {
    // The one option whose failure is SILENT: a non-callable normalizer turns
    // every query into an empty result, and an empty result is a legitimate
    // answer from this library. So it is the one option validated here.
    expect(() => createDataset({ normalizer: "nfkd" as unknown as (v: string) => string })).toThrow(
      TypeError,
    );
    expect(() => createDataset({ normalizer: "nfkd" as unknown as (v: string) => string })).toThrow(
      /createDataset: `normalizer` must be a function/,
    );
    // Absent is fine; that is the default.
    expect(() => createDataset({})).not.toThrow();
  });

  it("ignores an unusable weight or floor, like kinds and limit do", () => {
    const dz = createDataset({ threshold: Number.NaN, searchWeights: { wilaya: Number.NaN } });
    expect(dz.search("setif")).toEqual(root.search("setif"));
  });
});

describe("createDataset builds no index of its own", () => {
  it("creating a view touches nothing", async () => {
    // The same discipline as tests/import-purity.test.ts, one level up: not
    // only must importing build nothing, CONFIGURING must build nothing either.
    // A view that warmed an index on construction would make "pay for what you
    // use" false for every consumer who builds one at module scope.
    vi.resetModules();
    const { createDataset: fresh } = await import("../packages/js/src/dataset");
    const { __indexState } = await import("../packages/js/src/indexes");
    const { __searchState } = await import("../packages/js/src/search");
    const { __communeDataState } = await import("../packages/js/src/generated/communes");

    fresh({ lang: "ar", include: ["commune"], threshold: 0.7, normalizer: (q) => q });

    expect(Object.entries(__indexState()).filter(([, built]) => built)).toEqual([]);
    expect(Object.entries(__searchState()).filter(([, built]) => built)).toEqual([]);
    expect(Object.entries(__communeDataState()).filter(([, built]) => built)).toEqual([]);
  });
});
