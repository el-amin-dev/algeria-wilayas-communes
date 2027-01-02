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
    // 84.67 kB, from 83.67 under ADR-026, which was itself down from 96.77. The
    // root carries both tables plus the 4336-key search corpus, which ADR-026
    // did not touch.
    //
    // THIS ROW GREW, and the budget did not. The rule in the header says a row
    // that comes in over gets investigated and a raise needs a justification; a
    // row that grows *inside* its budget still owes one, so here it is, split
    // because the two halves of ADR-028 cost very differently:
    //
    //   +0.29 kB  `fields`, `boost` and `threshold` in search.ts -- three
    //             resolvers, three tier gates and the clamp.
    //   +0.64 kB  `createDataset` and `formatName`, of which roughly a third is
    //             the two TypeError messages. Those are not decoration: they are
    //             the only marker a bundler cannot rename, which is what the
    //             tree-shaking proof greps for. See ADR-028.
    //   +0.07 kB  the review fixes: copying `include` and `searchWeights` on the
    //             way into a view instead of aliasing the caller's objects, and
    //             two error messages that now state the right failure mode. A
    //             frozen view that a later `push` could reconfigure was worth
    //             more than 70 bytes.
    //
    // Measured by building with the `export { createDataset, formatName }` line
    // removed from index.ts, which is the only honest way to attribute it.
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
    //
    // ADR-028 added `createDataset` to the root -- the widest export in the
    // package, reaching every accessor and the whole of search.ts -- and this
    // row did not move: 3.06 kB before and after, and 3,720 B before and after
    // in the unminified fixture `pnpm treeshake:proof` builds. That is the
    // feature's acceptance criterion, and this row is half of its proof; the
    // other half is the two sentinel strings that proof greps for, since 3.06
    // rounds the same whether or not a few hundred bytes of code sneaked in.
    //
    // It did move once, by 31 B, and the cause is worth keeping: the three tier
    // ceilings were written `PREFIX_BASE + PREFIX_SPAN`, and a module-scope
    // `const x = a + b` is an initializer esbuild will not fold, so the three
    // constants and the four they derive from survived into a bundle that
    // imports nothing but `getWilayas`. They are literals now.
    name: "root, getWilayas only",
    path: "packages/js/dist/index.mjs",
    import: "{ getWilayas }",
    limit: "3.4 kB",
    gzip: true,
  },
];
