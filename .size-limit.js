/**
 * Gzip size budgets, enforced by `pnpm size`.
 *
 * ── These numbers were measured, not chosen ─────────────────────────────────
 *
 * Every limit below is the first real measurement of the built entry plus ~8 %
 * headroom. The session-4 spec proposed budgets seeded from a projected
 * "normalized data floor" (/communes < 30 kB, root < 40 kB); those projections
 * do not survive contact with the build and are not used. See ADR-008 for the
 * measurement that explains why: normalizing the records cut the raw payload by
 * 59 % but gzip had already collapsed the denormalized repetition, so the
 * compressed size did not move.
 *
 * **The rule for changing a number here:** a build that comes in *under* budget
 * with more than ~30 % slack gets the budget lowered in the same PR. A build
 * that comes in *over* gets investigated — `pnpm size:why` prints the
 * composition — and the budget is raised only with a one-line justification in
 * the PR description. A budget quietly raised to match a regression is worse
 * than no budget.
 *
 * ── Why this file is .js and not .json ──────────────────────────────────────
 *
 * Because the `root, getWilayas only` row below is not self-explanatory and a
 * JSON file cannot say so. A number without its reason gets "fixed" by the next
 * person who sees it.
 */

export default [
  {
    // The metadata-split payoff, and the headline number of this session:
    // a wilaya <select> costs 2.35 kB gzip instead of the root's 83.67 kB.
    name: "/wilayas",
    path: "packages/js/dist/wilayas.mjs",
    import: "*",
    limit: "2.6 kB",
    gzip: true,
  },
  {
    // 12.89 kB, from 16.18. ADR-026: the 558 daïras are row tuples now, and the
    // `wilaya` column and the `en` name are derived by the row mapper rather
    // than emitted per record.
    name: "/dairas",
    path: "packages/js/dist/dairas.mjs",
    import: "*",
    limit: "14 kB",
    gzip: true,
  },
  {
    // 50.92 kB, from 64.31 — the largest single cut in the package, and the
    // subject of ADR-026. The commune table is the one place where dropping the
    // repeated object keys is worth a hand-written row mapper.
    name: "/communes",
    path: "packages/js/dist/communes.mjs",
    import: "*",
    limit: "55 kB",
    gzip: true,
  },
  {
    // `ignore: ["zod"]` is load-bearing, not a convenience. zod is an OPTIONAL
    // PEER and `tsup.config.ts` marks it external, so it is never in the
    // tarball — but it IS a devDependency, so size-limit resolves and bundles it
    // unless told not to. Without this the row reports 136 kB for a file that
    // ships 39 kB, and the budget measures the wrong artifact entirely.
    //
    // 38.95 kB, from 48.87. The whole cut is ADR-026's: this entry carries the
    // commune tier so that `addressSchema` can validate commune membership.
    name: "/zod",
    path: "packages/js/dist/zod.mjs",
    import: "*",
    ignore: ["zod"],
    limit: "42 kB",
    gzip: true,
  },
  {
    // The /zod counterpart of the `root, getWilayas only` row below, and it
    // reports the same shape of problem: `addressSchema` validates commune
    // membership, so `src/zod.ts` imports the commune tier, so a consumer who
    // wants nothing but the five-digit postal regex still downloads the entire
    // 1541-record table. Measured at 38.8 kB against 38.95 kB for the whole
    // module -- importing one schema saves essentially nothing. ADR-026 made the
    // table a fifth smaller; it did not make this row's point any less true.
    //
    // Recorded rather than fixed. Splitting `addressSchema` into its own entry
    // would fix it and adds a permanent public subpath, which is a decision for
    // the pre-2.0.0 cut-down pass (ADR-009), not a change to slip in here.
    name: "/zod, postalCodeSchema only",
    path: "packages/js/dist/zod.mjs",
    import: "{ postalCodeSchema }",
    ignore: ["zod"],
    limit: "42 kB",
    gzip: true,
  },
  {
    // 51.09 kB, from 64.26. The v1 projections are built over the same two
    // generated tables, so ADR-026 lands here untouched by anything in /legacy.
    name: "/legacy",
    path: "packages/js/dist/legacy.mjs",
    import: "*",
    limit: "55 kB",
    gzip: true,
  },
  {
    // 83.67 kB, from 96.77. The root carries both tables plus the 4336-key
    // search corpus, which ADR-026 does not touch -- so this row moved by
    // exactly what the two data tables saved and not a byte more.
    name: "root, full API",
    path: "packages/js/dist/index.mjs",
    import: "*",
    limit: "90 kB",
    gzip: true,
  },
  {
    // 3.06 kB, from 64.06 kB. This row spent two releases asserting that the
    // cut was impossible, and the note it carried said so: "It does not, and
    // cannot". It named one real cause and missed the one that actually bound.
    //
    // The cause it named: `api.ts`'s `getWilayas` calls `wantsLegacyView(opts)`,
    // which lived in `asof.ts` beside `import { COMMUNES }`. True, and fixed by
    // splitting the three record-level views into `asof-records.ts` — the split
    // is by DATA DEPENDENCY, not by topic. That alone changed nothing.
    //
    // The cause it missed: `api.ts` ran `Object.freeze(COMMUNES)` at module
    // scope. A top-level statement that names the array executes on import, so
    // no bundler may drop it; `sideEffects: false` lets a bundler drop an unused
    // MODULE, and `api.ts` is the most used module in the package. Moving that
    // freeze into `getCommunes`, where the array is handed out, keeps the
    // guarantee exactly — the array cannot be reached without calling the
    // accessor that freezes it, and re-freezing is O(1) — and lets the data go.
    //
    // The lesson worth keeping: "no bundler may drop it" was the right
    // diagnosis of the wrong line. A module-scope call is a side effect even
    // when it looks like a declaration, and `sideEffects: false` does not make
    // one disappear.
    //
    // A wilaya <select> imported from the root now costs 3.06 kB instead of
    // 64.06. `/wilayas` at 2.35 kB is still smaller and still the right import
    // for that one job; the gap is no longer 27x.
    name: "root, getWilayas only",
    path: "packages/js/dist/index.mjs",
    import: "{ getWilayas }",
    limit: "3.4 kB",
    gzip: true,
  },
];
