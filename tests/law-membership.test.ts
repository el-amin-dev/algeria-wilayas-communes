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
const translations = fixture.translations as Record<string, unknown>;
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
    const codes = Object.keys(lawWilayas)
      .map(Number)
      .sort((a, b) => a - b);
    expect(codes).toStrictEqual([
      3, 5, 7, 12, 13, 14, 17, 26, 28, 32, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69,
    ]);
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

  /**
   * Similarity on folded names, 0..1. Only ever used to VALIDATE the alias map,
   * never to compare commune names: `Maarif` and `Maadid` score 0.67, which is
   * why the membership comparison above is exact and this is not.
   */
  function similarity(a: string, b: string): number {
    const x = fold(a);
    const y = fold(b);
    if (x === y) return 1;
    // Longest-common-subsequence ratio: enough to rank candidates, and it needs
    // no dependency. The threshold that matters here is "is something else
    // closer", not any absolute score.
    let previous = new Array<number>(y.length + 1).fill(0);
    for (let i = 1; i <= x.length; i += 1) {
      const current = new Array<number>(y.length + 1).fill(0);
      for (let j = 1; j <= y.length; j += 1) {
        current[j] =
          x[i - 1] === y[j - 1]
            ? (previous[j - 1] ?? 0) + 1
            : Math.max(previous[j] ?? 0, current[j - 1] ?? 0);
      }
      previous = current;
    }
    return (2 * (previous[y.length] ?? 0)) / (x.length + y.length);
  }

  it("closes the escape hatch: no other commune in the wilaya is a closer match", () => {
    // An alias is the one way to make a `missing`/`extra` failure go away without
    // changing data. A maintainer facing a real membership error could silence it
    // by adding one row, and the three assertions below would all still pass --
    // they check that an alias is used and does real work, and a WRONG alias
    // satisfies both. This is the assertion that makes the map load-bearing.
    //
    // It is also not hypothetical. The first commit of this fixture had four
    // Medea rows forming a 4-cycle, because the map was generated by a greedy
    // pass in list order: `Deux Bassins` took the best remaining candidate, and
    // three correct pairs each moved one step down the chain. Set comparison
    // cannot see a permutation inside one wilaya's set -- the same blind spot,
    // one level down, as the balanced swaps this whole file exists to catch.
    const offenders: string[] = [];
    for (const [code, entry] of Object.entries(lawWilayas)) {
      const shipped = byWilaya.get(Number(code)) ?? [];
      for (const lawName of entry.communes) {
        const ours = aliases[lawName];
        if (ours === undefined) continue;
        if (translations[lawName] !== undefined) continue; // declared, justified by meaning
        const mine = similarity(lawName, ours);
        const closer = shipped.filter(
          (other) => other !== ours && similarity(lawName, other) > mine,
        );
        if (closer.length > 0) {
          offenders.push(
            `wilaya ${code}: "${lawName}" is mapped to "${ours}" (${mine.toFixed(2)}) but ` +
              `${closer.map((c) => `"${c}" (${similarity(lawName, c).toFixed(2)})`).join(", ")} ` +
              `${closer.length === 1 ? "is" : "are"} closer`,
          );
        }
      }
    }
    expect(offenders).toStrictEqual([]);
  });

  it("every declared translation is a real exemption, not a way around the rule", () => {
    // A translation is exempt from the closest-match rule, so the exemption list
    // is itself an escape hatch and gets the same treatment: each entry must be
    // an alias, must name its wilaya and a reason, and must actually NEED the
    // exemption -- if it would pass the rule anyway, it is a spelling and
    // belongs in the map without special pleading.
    for (const [lawName, info] of Object.entries(translations)) {
      if (lawName.startsWith("$")) continue;
      const record = info as { dataset: string; wilaya: number; why: string };
      expect(aliases[lawName], `${lawName} is declared a translation but is not in the map`).toBe(
        record.dataset,
      );
      expect(record.why.length, `${lawName} needs a reason`).toBeGreaterThan(20);

      const shipped = byWilaya.get(record.wilaya) ?? [];
      const mine = similarity(lawName, record.dataset);
      const closer = shipped.filter(
        (other) => other !== record.dataset && similarity(lawName, other) > mine,
      );
      expect(
        closer.length,
        `"${lawName}" -> "${record.dataset}" does not need a translation exemption: nothing in ` +
          `wilaya ${String(record.wilaya)} folds closer. Move it to lawSpellingToDataset.`,
      ).toBeGreaterThan(0);
    }
  });

  it("keeps the spelling map honest: every entry is used, and none is a no-op", () => {
    const used = new Set<string>();
    for (const entry of Object.values(lawWilayas)) {
      for (const name of entry.communes) if (aliases[name] !== undefined) used.add(name);
    }
    // An unused alias is either a typo or a leftover from a fix that landed in
    // the data -- both worth knowing about.
    expect([...Object.keys(aliases)].filter((name) => !used.has(name))).toStrictEqual([]);
    // An alias that folds to its own key earns nothing and hides intent.
    expect(Object.entries(aliases).filter(([law, ours]) => fold(law) === fold(ours))).toStrictEqual(
      [],
    );
  });
});
