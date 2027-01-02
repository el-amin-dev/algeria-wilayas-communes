import { describe, expect, it } from "vitest";

import fixture from "../shared/fixtures/loi-26-06-membership.json" with { type: "json" };
import { getCommunes } from "../packages/js/src/index.js";

/**
 * The test that was missing.
 *
 * ADR-024 records fourteen communes that sat in the wrong wilaya, in two
 * PERFECTLY BALANCED swaps -- four traded between 28 M'Sila and 68 Bou Saada,
 * three between 32 El Bayadh and 69 El Abiodh Sidi Cheikh. Every count this
 * repository asserts stayed correct throughout: each wilaya held exactly the
 * number of communes its own article in the law states, the national total
 * stayed 1541, and `shared/validate.py` reported "all counts consistent".
 *
 * Cardinality cannot detect a permutation, and neither can a digest of the
 * dataset over itself. The only check that finds it compares each wilaya's
 * commune NAMES against the list printed in the Journal Officiel -- which is
 * what `shared/fixtures/loi-26-06-membership.json` holds, verbatim, for the
 * twenty-one wilayas Loi 26-06 enumerates.
 *
 * WHY THE SPELLING MAP IS EXHAUSTIVE RATHER THAN FUZZY. A similarity threshold
 * would quietly absorb a real error: `Maarif` and `Maadid` are closer to each
 * other than several of the genuine spelling pairs below. So every accepted
 * difference is listed by hand, and anything unlisted fails. That makes the
 * test noisy exactly once per real data change, which is the point.
 */

const NORMALIZE_STRIP = /[^a-z0-9]/g;

/** Fold accents and punctuation so `Aïn El Meleh` and `Ain El Melh` differ only where they truly differ. */
function fold(name: string): string {
  return name
    .replace(/\u2019/g, "'")
    .normalize("NFD")
    .replace(/\p{Mn}/gu, "")
    .toLowerCase()
    .replace(NORMALIZE_STRIP, "");
}

const aliases = fixture.lawSpellingToDataset as Record<string, string>;
const lawWilayas = fixture.wilayas as Record<
  string,
  { article: string; statedCount: number; communes: string[] }
>;

/** The law's name, mapped through the accepted spelling map, folded for comparison. */
function asDataset(lawName: string): string {
  return fold(aliases[lawName] ?? lawName);
}

describe("every wilaya Loi 26-06 enumerates holds exactly the communes it lists", () => {
  const communes = getCommunes();

  const byWilaya = new Map<number, string[]>();
  for (const commune of communes) {
    const list = byWilaya.get(commune.wilaya) ?? [];
    list.push(commune.name.fr);
    byWilaya.set(commune.wilaya, list);
  }

  it("covers the ten amended wilayas and the eleven new ones", () => {
    const codes = Object.keys(lawWilayas).map(Number).sort((a, b) => a - b);
    expect(codes).toStrictEqual([3, 5, 7, 12, 13, 14, 17, 26, 28, 32, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69]);
    // The eleven new wilayas hold 108 communes between them -- the figure the
    // reform model publishes, here re-derived from the law's own lists.
    const newTotal = codes
      .filter((code) => code >= 59)
      .reduce((sum, code) => sum + (lawWilayas[String(code)]?.communes.length ?? 0), 0);
    expect(newTotal).toBe(108);
  });

  it("parsed each article's list to the count the article itself states", () => {
    for (const [code, entry] of Object.entries(lawWilayas)) {
      expect(entry.communes, `wilaya ${code} (${entry.article})`).toHaveLength(entry.statedCount);
    }
  });

  for (const [code, entry] of Object.entries(lawWilayas)) {
    it(`wilaya ${code} matches ${entry.article} name for name`, () => {
      const shipped = byWilaya.get(Number(code)) ?? [];
      expect(shipped, `wilaya ${code} commune count`).toHaveLength(entry.statedCount);

      const shippedFolded = new Set(shipped.map(fold));
      const lawFolded = new Set(entry.communes.map(asDataset));

      const missing = entry.communes.filter((name) => !shippedFolded.has(asDataset(name)));
      const extra = shipped.filter((name) => !lawFolded.has(fold(name)));

      // Reported together: a swap shows up as a name on each side, and seeing
      // both at once is what makes it diagnosable.
      expect(
        { missing, extra },
        `wilaya ${code} (${entry.article}) disagrees with the Journal Officiel`,
      ).toStrictEqual({ missing: [], extra: [] });
    });
  }

  it("keeps the spelling map honest: every entry is used, and none is a no-op", () => {
    const used = new Set<string>();
    for (const entry of Object.values(lawWilayas)) {
      for (const name of entry.communes) if (aliases[name] !== undefined) used.add(name);
    }
    // An unused alias is either a typo or a leftover from a fix that landed in
    // the data -- both worth knowing about.
    expect([...Object.keys(aliases)].filter((name) => !used.has(name))).toStrictEqual([]);
    // An alias that folds to its own key earns nothing and hides intent.
    expect(Object.entries(aliases).filter(([law, ours]) => fold(law) === fold(ours))).toStrictEqual([]);
  });
});
