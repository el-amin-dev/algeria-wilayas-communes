/**
 * The three options session 7 added to `SearchOptions`: `fields`, `boost` and
 * `threshold` (ADR-028).
 *
 * They are in their own file rather than appended to `tests/search.test.ts`
 * because they make a different *kind* of claim. That file pins what the four
 * tiers return; this one pins what happens when a caller reshapes the ranking —
 * which is where the two interesting invariants live:
 *
 * 1. **`threshold` is a candidate reduction, not a filter.** Asserted with the
 *    key-comparison counter, not with a timing. A tier the threshold proves
 *    cannot produce a qualifying result must not be *scanned and discarded*, it
 *    must not be entered at all, and `__searchStats()` is the only way to say
 *    that without a flaky stopwatch.
 * 2. **`boost` suspends the cross-tier guarantee and nothing else.** The array
 *    it returns is still correctly ordered; what it gives up is the promise that
 *    the scan saw everything that could have ranked. That distinction is the
 *    whole warning on the option, so it is tested in both directions.
 *
 * The defaults are pinned too, in the first block: every assertion in
 * `tests/search.test.ts` and every row of `shared/fixtures/search.json` is a
 * statement about a call that passes none of these three, so "absent behaves as
 * before" is the precondition for all of them.
 */

import { beforeEach, describe, expect, it } from "vitest";

import { search } from "../packages/js/src/index";

import type { SearchResult } from "../packages/js/src/index";
import { __resetSearchStats, __searchStats } from "../packages/js/src/search";

/** ADR-006's canonical row. */
const SETIF = 19;

/** Key comparisons performed by one call, from a zeroed counter. */
function comparisons(run: () => unknown): number {
  __resetSearchStats();
  run();
  return __searchStats().comparisons;
}

describe("the defaults are unchanged", () => {
  it("an unoptioned call is identical to one passing the three inert values", () => {
    // `boost: {}` and `threshold: 0` must be exactly "unset", because the view
    // in `createDataset` fills them in from its own defaults and an inert value
    // that is not inert would change every search made through a view.
    expect(search("setif", { boost: {}, threshold: 0 })).toEqual(search("setif"));
    expect(search("ain", { threshold: 0 })).toEqual(search("ain"));
  });

  it("scores still land in the published bands", () => {
    expect(search("setif")[0]?.score).toBe(1);
    expect(search("ain")[0]?.score).toBeCloseTo(0.775, 5);
  });
});

describe("fields — the set-valued lang", () => {
  it("asks for one layer, exactly like lang", () => {
    expect(search("سطيف", { fields: ["ar"] })[0]?.matched).toBe("ar");
    expect(search("سطيف", { fields: ["ar"] })).toEqual(search("سطيف", { lang: "ar" }));
    expect(search("setif", { fields: ["fr"] })).toEqual(search("setif", { lang: "fr" }));
  });

  it("asks for a pair, which lang cannot express", () => {
    // The capability gap that justifies the option: "French and English but not
    // Arabic" is not a value `lang` has.
    expect(search("سطيف", { fields: ["fr", "en"] })).toEqual([]);
    expect(search("setif", { fields: ["fr", "en"] }).length).toBeGreaterThan(0);
    expect(search("سطيف", { fields: ["ar", "fr"] })[0]?.matched).toBe("ar");
  });

  it('"en" carries the override table, and necessarily the French keys with it', () => {
    // There is no English-only key set to ask for: `en` IS the French keys plus
    // a one-entry exonym table. Both halves are asserted so a future refactor
    // cannot quietly make `fields: ["en"]` mean "overrides only".
    expect(search("algiers", { fields: ["en"] })[0]?.matched).toBe("en");
    expect(search("alger", { fields: ["en"] })[0]?.matched).toBe("fr");
    expect(search("algiers", { fields: ["ar", "en"] })[0]?.matched).toBe("en");
  });

  it("wins over lang when both are given", () => {
    // Intersecting them would turn a typo in one into an empty dataset.
    expect(search("سطيف", { lang: "fr", fields: ["ar"] })[0]?.matched).toBe("ar");
    expect(search("setif", { lang: "ar", fields: ["fr"] })[0]?.item.name.fr).toBe("Setif");
  });

  it("an empty or unrecognised set returns nothing, and builds no index", () => {
    // Same convention as `kinds: []`, and deliberately not "fall back to all
    // layers" -- that would make an empty array mean its opposite.
    expect(search("setif", { fields: [] })).toEqual([]);
    expect(search("setif", { fields: ["de" as "fr"] })).toEqual([]);
    // The shared frozen empty array, as every other miss in the library.
    expect(Object.isFrozen(search("setif", { fields: [] }))).toBe(true);
    expect(comparisons(() => search("setif", { fields: [] }))).toBe(0);
  });
});

describe("boost — per-kind score multipliers", () => {
  it("reorders kinds that tied", () => {
    // `Setif` is a wilaya, a daira and a commune, all exact at 1.0, so the
    // unboosted order is the kind tie-break. Halving the wilaya moves it last
    // without touching the other two.
    expect(search("setif").map((r) => r.kind)).toEqual(["wilaya", "daira", "commune"]);
    const boosted = search("setif", { boost: { wilaya: 0.5 } });
    expect(boosted.map((r) => r.kind)).toEqual(["daira", "commune", "wilaya"]);
    expect(boosted.map((r) => r.score)).toEqual([1, 1, 0.5]);
  });

  it("clamps at 1.0, so a boost cannot lift a result past the band ceiling", () => {
    // Stated on the option and asserted here, because "boost the kind I want"
    // is the first thing a reader tries and it does nothing for an exact hit.
    expect(search("setif", { boost: { wilaya: 4 } })[0]?.score).toBe(1);
    expect(search("setif", { boost: { wilaya: 4 } }).map((r) => r.kind)).toEqual([
      "wilaya",
      "daira",
      "commune",
    ]);
    // Mid-band it does move, because there is room below the ceiling.
    const plain = search("ain", { kinds: ["commune"], limit: 1 })[0]?.score ?? 0;
    expect(
      search("ain", { kinds: ["commune"], limit: 1, boost: { commune: 1.1 } })[0]?.score,
    ).toBeCloseTo(Math.min(1, plain * 1.1), 5);
  });

  it("a factor of 0 keeps the record and zeroes its score", () => {
    // 0 is a real factor, not "unset": the result is still returned, last.
    const out = search("setif", { boost: { wilaya: 0, daira: 0 } });
    expect(out.map((r) => r.kind)).toEqual(["commune", "wilaya", "daira"]);
    expect(out[1]?.score).toBe(0);
  });

  it("ignores a factor that is not a finite number >= 0", () => {
    // `Number(req.query.boost)` is `NaN` for `?boost=high`, and a NaN factor
    // multiplies every score into NaN -- which compares false against any
    // threshold, so every result would vanish with no error anywhere.
    expect(search("setif", { boost: { wilaya: Number.NaN } })).toEqual(search("setif"));
    expect(search("setif", { boost: { wilaya: Infinity } })).toEqual(search("setif"));
    expect(search("setif", { boost: { wilaya: -2 } })).toEqual(search("setif"));
  });

  it("suspends the cross-tier guarantee, and says so honestly", () => {
    // The warning on the option, made concrete. De-boosting a kind can push an
    // exact hit below a full-price hit from a later tier -- which is fine for
    // the ORDER of what was collected, and is exactly why the scan's `limit`
    // short-circuit stops being a guarantee.
    const out = search("setif", { boost: { wilaya: 0.4, daira: 0.4, commune: 0.4 } });
    const scores = out.map((r) => r.score);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
    expect(scores[0]).toBeCloseTo(0.4, 5);
  });
});

describe("threshold — a floor that prunes the scan", () => {
  it("drops everything below it, on the boosted score", () => {
    for (const r of search("ain", { threshold: 0.7 })) expect(r.score).toBeGreaterThanOrEqual(0.7);
    // Boost first, floor second: a de-boosted exact hit falls through the floor.
    expect(search("setif", { boost: { wilaya: 0.5 }, threshold: 0.9 }).map((r) => r.kind)).toEqual([
      "daira",
      "commune",
    ]);
  });

  it("counts only qualifying results against limit", () => {
    // The reason it is applied at collection time rather than to the finished
    // array: a trailing filter would truncate to 20 and then hand back 3.
    const out = search("ain", { limit: 20, threshold: 0.7 });
    expect(out).toHaveLength(20);
    for (const r of out) expect(r.score).toBeGreaterThanOrEqual(0.7);
  });

  it("skips the tiers it proves cannot qualify, rather than scanning them", () => {
    // The claim that makes `threshold` more than sugar. `search("setif")` walks
    // the substring tier over all 4336 keys; with a 0.7 floor that tier tops out
    // at 0.6 and is not entered, which the comparison counter can see and a
    // stopwatch cannot.
    const plain = comparisons(() => search("setif"));
    const floored = comparisons(() => search("setif", { threshold: 0.7 }));
    expect(plain).toBeGreaterThan(2000);
    expect(floored).toBeLessThan(10);
    // Above the prefix ceiling only the exact tier survives: one Map lookup.
    expect(comparisons(() => search("setif", { threshold: 0.95 }))).toBe(1);
  });

  it("pins each tier ceiling to the band it is supposed to cap", () => {
    // `search.ts` holds the three ceilings as plain literals -- 0.9, 0.6, 0.35 --
    // rather than as `PREFIX_BASE + PREFIX_SPAN`, because the derived form is an
    // initializer esbuild will not fold and it cost the `root, getWilayas only`
    // budget 31 B gzip. This is where the arithmetic moved, and it is a stronger
    // claim than the expression was: it asserts the number the tier gate
    // ACTUALLY uses, seen from outside, rather than the number the module
    // computes. A floor exactly AT a ceiling must leave the tier running; a hair
    // above it must remove the tier entirely, which the counter can see.
    //
    // One comparison is the exact tier's single Map lookup -- the floor below
    // which nothing is left to skip.
    expect(comparisons(() => search("setif", { threshold: 0.9 }))).toBeGreaterThan(1);
    expect(comparisons(() => search("setif", { threshold: 0.91 }))).toBe(1);

    const withSubstring = comparisons(() => search("setif", { threshold: 0.6 }));
    const withoutSubstring = comparisons(() => search("setif", { threshold: 0.61 }));
    expect(withSubstring).toBeGreaterThan(2000);
    expect(withoutSubstring).toBeLessThan(10);

    const withFuzzy = comparisons(() => search("algier", { fuzzy: true, threshold: 0.35 }));
    const withoutFuzzy = comparisons(() => search("algier", { fuzzy: true, threshold: 0.36 }));
    expect(withFuzzy).toBeGreaterThan(withoutFuzzy);
  });

  it("answers a floor above 1.0 with nothing, before building any index", () => {
    expect(search("setif", { threshold: 1.5 })).toEqual([]);
    expect(comparisons(() => search("setif", { threshold: 1.5 }))).toBe(0);
  });

  it("does not let a boost smuggle a result past a skipped tier", () => {
    // The prune is computed against the LARGEST boost in play. With
    // `commune: 2`, a 0.6 substring hit can reach 1.0, so a 0.7 floor must NOT
    // skip the substring tier -- and the proof is that the result exists.
    const out = search("lahdjar", { kinds: ["commune"], threshold: 0.7, boost: { commune: 2 } });
    expect(out.length).toBeGreaterThan(0);
    for (const r of out) expect(r.score).toBeGreaterThanOrEqual(0.7);
    // Without the boost the same query and floor find nothing: `lahdjar` is a
    // substring hit, never a prefix one.
    expect(search("lahdjar", { kinds: ["commune"], threshold: 0.7 })).toEqual([]);
  });

  it("gates the fuzzy tier on its own ceiling", () => {
    expect(search("algier", { fuzzy: true }).map((r) => r.item.name.fr)).toEqual(["Alger"]);
    // The fuzzy band tops out at 0.35, so any floor above it removes the tier.
    expect(search("algier", { fuzzy: true, threshold: 0.4 })).toEqual([]);
    expect(search("algier", { fuzzy: true, threshold: 0.35 }).map((r) => r.item.name.fr)).toEqual([
      "Alger",
    ]);
  });

  it("ignores a non-finite floor rather than rejecting everything", () => {
    // `Number(req.query.min)` on `?min=high` is NaN, and NaN compares false
    // against every score: an unguarded NaN returns [] with no error at all.
    expect(search("setif", { threshold: Number.NaN })).toEqual(search("setif"));
    expect(search("setif", { threshold: -1 })).toEqual(search("setif"));
  });
});

describe("thresholding is equivalent to filtering, which is why the prune is sound", () => {
  /** A result, flattened to something comparable across two calls. */
  const shape = (results: readonly SearchResult[]): string =>
    results.map((r) => `${r.kind}:${String(r.wilaya.code)}:${r.item.name.fr}:${r.score}`).join("|");

  it("returns exactly what an unthresholded search filtered by hand would", () => {
    // THE soundness claim behind skipping a tier, asserted rather than argued.
    // The argument is that the four bands do not overlap, so a floor above a
    // tier's ceiling proves the tier can emit nothing qualifying -- and a second
    // argument, less obvious, that a record the floor rejected in one tier
    // cannot come back in a later one: rejection deliberately does not mark it
    // `seen`, so the later tiers DO re-test it. Rejecting at prefix needs a
    // floor above 0.7; reaching the substring tier needs one at or below 0.6;
    // the two cannot both hold. Same for fuzzy.
    //
    // A proof by reading is only as good as the reader, so this is the proof by
    // exhaustion over the shapes that matter: every band edge, both sides of
    // every ceiling, fuzzy on and off, and a one-character query that forces the
    // full 4336-key substring scan.
    const queries = [
      "setif",
      "alger",
      "adrar",
      "ain",
      "bejaia",
      "سطيف",
      "msila",
      "algiers",
      "lahdjar",
      "a",
      "ain lahdjar",
    ];
    const thresholds = [0, 0.25, 0.3, 0.35, 0.4, 0.5, 0.6, 0.7, 0.775, 0.9, 1];
    const mismatches: string[] = [];

    for (const query of queries) {
      for (const threshold of thresholds) {
        for (const fuzzy of [false, true]) {
          // A large limit on both sides: `limit` truncates the SCAN, and this
          // case is about the floor, not about the cap.
          const floored = search(query, { threshold, fuzzy, limit: 5000 });
          const byHand = search(query, { fuzzy, limit: 5000 }).filter((r) => r.score >= threshold);
          if (shape(floored) !== shape(byHand)) {
            mismatches.push(`${query} @ ${String(threshold)} fuzzy=${String(fuzzy)}`);
          }
        }
      }
    }

    expect(mismatches).toEqual([]);
    // The control: without it, a `search` that returned [] for everything would
    // satisfy the equality above perfectly.
    expect(search("ain", { limit: 5000 }).length).toBeGreaterThan(100);
    expect(search("ain", { threshold: 0.7, limit: 5000 }).length).toBeGreaterThan(10);
  });
});

describe("a boost never puts a score outside its band", () => {
  it("holds across query x floor x factor x kind", () => {
    // The region the equivalence sweep above does NOT reach: it passes no
    // `boost`, and `boost` is the option that makes the bands overlap. Two
    // invariants, both of which the clamp and `publishedScore` are responsible
    // for: a published score is in [0, 1], and no published score is below the
    // floor that was asked for. The second is what catches a `boost` applied
    // after the floor instead of before it.
    //
    // It also reaches the one place the fuzzy tier can compute 0.4 -- a
    // de-boosted kind under a floor, where a threshold-rejected exact hit is
    // re-tested by the fuzzy tier at distance 0. See `fuzzyAt`'s note: the
    // monotonicity argument says that 0.4 is never published, and this is where
    // it would show up if it were.
    const queries = ["setif", "alger", "adrar", "ain", "bejaia", "سطيف", "msila", "algiers"];
    const floors = [0, 0.1, 0.2, 0.3, 0.34, 0.35, 0.4, 0.6, 0.7, 0.9, 1];
    const factors = [0, 0.2, 0.5, 1, 2, 5];
    const kinds = ["wilaya", "daira", "commune"] as const;
    const offenders: string[] = [];
    let seen = 0;

    for (const query of queries) {
      for (const threshold of floors) {
        for (const factor of factors) {
          for (const kind of kinds) {
            const results = search(query, {
              fuzzy: true,
              threshold,
              boost: { [kind]: factor },
              limit: 5000,
            });
            for (const r of results) {
              seen++;
              if (!(r.score >= 0 && r.score <= 1)) {
                offenders.push(
                  `${query}/${String(threshold)}/${String(factor)}/${kind}: ${String(r.score)} outside [0,1]`,
                );
              }
              if (r.score < threshold) {
                offenders.push(
                  `${query}/${String(threshold)}/${String(factor)}/${kind}: ${String(r.score)} under its floor`,
                );
              }
            }
          }
        }
      }
    }

    expect(offenders).toEqual([]);
    // The control: 0 results would satisfy both invariants vacuously.
    expect(seen).toBeGreaterThan(1000);
  });
});

describe("the options compose with the ones that came before", () => {
  beforeEach(() => {
    __resetSearchStats();
  });

  it("works with wilaya scoping and kinds together", () => {
    const out = search("ain", {
      wilaya: SETIF,
      kinds: ["commune"],
      threshold: 0.7,
      // 0.95 and not 0.9: the prefix hits for `ain` inside Setif score 0.7545
      // to 0.775, and a 0.9 factor puts every one of them *under* the floor.
      // That is the option behaving correctly and is worth recording here,
      // because it is how the first draft of this test failed.
      boost: { commune: 0.95 },
    });
    expect(out.length).toBeGreaterThan(0);
    for (const r of out) {
      expect(r.kind).toBe("commune");
      expect(r.wilaya.code).toBe(SETIF);
      expect(r.score).toBeGreaterThanOrEqual(0.7);
    }
  });

  it("an empty query still short-circuits ahead of all of them", () => {
    expect(search("", { threshold: 0.9, boost: { wilaya: 2 }, fields: ["ar"] })).toEqual([]);
    expect(comparisons(() => search("   ", { threshold: 0.9 }))).toBe(0);
  });
});
