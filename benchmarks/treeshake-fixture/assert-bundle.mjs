/**
 * The tree-shaking proof — **a byte assertion on a real bundle, not a
 * screenshot.**
 *
 * `pnpm size` already budgets `dist/wilayas.mjs` as a file. This goes one step
 * further and asks the question a user actually asks: *if I import `getWilayas`
 * into my app and run my bundler over it, what do I ship?* So it drives a real
 * Vite production build over the package's real `exports` map and then greps and
 * weighs the output.
 *
 * Every assertion is two-sided, because a one-sided one is satisfied by a build
 * that emitted nothing:
 *
 * 1. the `wilayas-only` bundle is under its gzip ceiling **and over a floor**;
 * 2. the commune-only sentinels are **absent** from it;
 * 3. the wilaya sentinels are **present** in it;
 * 4. the `full` control bundle **contains** the commune sentinels;
 * 5. all of 1–3 again for `getWilayas` imported from the package ROOT, which is
 *    what people actually write and which cost 64 kB until v3;
 * 6. the `createDataset` / `formatName` sentinels are **absent** from both
 *    wilayas-only bundles and **present** in the control. That is assertion
 *    2's shape applied to a FEATURE rather than to data, and it needs a
 *    different kind of sentinel for a reason `sentinels.mjs` sets out: an
 *    identifier is renamed by any minifier, so the marker has to be a string
 *    literal the feature's own code holds.
 *
 * **Assertions 1's floor, 3 and 4 are not optional, and 1's floor and 3 were
 * missing from the first version of this file.** An upper bound plus an absence
 * check is *exactly* the shape that passes against an empty bundle: a refactor
 * that made `WILAYAS` unreachable from `getWilayas()` would have produced
 * ~200 B, reported "sentinels absent OK", boasted a 500x size ratio, and exited
 * 0 while shipping a library that returns nothing. Same discipline as the
 * `--force` control in `import-time.bench.mjs`.
 *
 * Sentinels are derived, never hardcoded — see `sentinels.mjs` for the daïra
 * collision that makes a hand-picked list a trap.
 */

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

import {
  COMMUNE_ONLY_SENTINELS,
  DAIRA_ONLY_SENTINELS,
  DATASET_ONLY_SENTINELS,
  WILAYA_PRESENT_SENTINELS,
} from "./sentinels.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const REPO_ROOT = join(HERE, "..", "..");
const CONFIG = join(HERE, "vite.config.ts");

/**
 * Gzip ceiling for the wilayas-only bundle.
 *
 * Measured at 2,436 B on this checkout; the ceiling is that plus ~11 % headroom,
 * on the same tighten-in-the-same-PR rule as `.size-limit.js`. The spec proposed
 * 3,072 B, which the build beats by 21 %.
 */
const WILAYAS_ONLY_CEILING = 2_700;

/**
 * Gzip floor for the same bundle.
 *
 * The 69 wilaya records with three names each do not compress below this. Its
 * only job is to fail when the bundle is empty or stubbed -- the case an upper
 * bound cannot see.
 */
const WILAYAS_ONLY_FLOOR = 1_500;

/**
 * Gzip ceiling and floor for the SAME function imported from the package root.
 *
 * Measured at 3,720 B on this checkout, plus ~10 % headroom. Before v3 the same
 * import was ~64 kB.
 *
 * NOTE THE BASELINE. This fixture builds UNMINIFIED (see `vite.config.ts`: the
 * assertions grep for readable commune names), so these bytes are not the
 * `.size-limit.js` bytes -- that row reports 3.06 kB for the same import because
 * it minifies first. Both are real; they answer different questions. Calibrating
 * this ceiling against the minified figure is a mistake that was made once here
 * already, and it fails loudly rather than quietly, which is the right way round.
 *
 * The root entry carries a little more than the `/wilayas` subpath -- the reform
 * constant and the `asOf` option check come with it -- which is why both rows
 * stay: the subpath is still the smaller import, and this one is no longer a 27x
 * penalty for using the documented name.
 *
 * The floor is shared with entry A: whatever else differs, the 69 wilaya records
 * have to be in there.
 */
const ROOT_ONLY_CEILING = 4_100;

const PACKAGE_DIST = join(REPO_ROOT, "packages", "js", "dist", "wilayas.mjs");
if (!existsSync(PACKAGE_DIST)) {
  console.error("packages/js/dist/ is missing. Run `pnpm build` before `pnpm treeshake:proof`.");
  process.exit(1);
}

/** Build one entry and return its concatenated JS output. */
function build(mode) {
  execFileSync(
    process.execPath,
    [
      join(REPO_ROOT, "node_modules", "vite", "bin", "vite.js"),
      "build",
      "--mode",
      mode,
      "--config",
      CONFIG,
    ],
    { cwd: REPO_ROOT, stdio: ["ignore", "ignore", "inherit"] },
  );

  const assets = join(HERE, "dist", mode, "assets");
  const js = readdirSync(assets)
    .filter((f) => f.endsWith(".js"))
    .map((f) => readFileSync(join(assets, f), "utf8"))
    .join("\n");

  return { js, gzip: gzipSync(Buffer.from(js), { level: 9 }).length };
}

const failures = [];

console.log("Tree-shaking proof — real Vite production builds\n");

// --- Entry A: getWilayas only ----------------------------------------------

const only = build("wilayas-only");
const withinBudget = only.gzip < WILAYAS_ONLY_CEILING && only.gzip > WILAYAS_ONLY_FLOOR;
console.log(
  `  wilayas-only bundle: ${String(only.gzip)} B gzip ` +
    `(floor ${String(WILAYAS_ONLY_FLOOR)}, ceiling ${String(WILAYAS_ONLY_CEILING)})  ` +
    `${withinBudget ? "OK" : "OUT OF RANGE"}`,
);
if (only.gzip >= WILAYAS_ONLY_CEILING) {
  failures.push(
    `wilayas-only is ${String(only.gzip)} B gzip, over the ${String(WILAYAS_ONLY_CEILING)} B ceiling`,
  );
}
if (only.gzip <= WILAYAS_ONLY_FLOOR) {
  failures.push(
    `wilayas-only is only ${String(only.gzip)} B gzip, under the ` +
      `${String(WILAYAS_ONLY_FLOOR)} B floor -- the 69 wilaya records cannot be in there. ` +
      "A stubbed or empty bundle passes every other check in this file.",
  );
}

const absent = WILAYA_PRESENT_SENTINELS.filter((w) => !only.js.includes(w));
console.log(
  absent.length === 0
    ? `  wilaya data present in wilayas-only: ${WILAYA_PRESENT_SENTINELS.join(", ")}  OK`
    : `  WILAYA DATA MISSING from wilayas-only: ${absent.join(", ")}`,
);
for (const w of absent) {
  failures.push(
    `the wilayas-only bundle does not contain "${w}", so it is not carrying the ` +
      "wilaya records at all. Every absence check in this file is vacuous until this passes.",
  );
}

const leaked = COMMUNE_ONLY_SENTINELS.filter((s) => only.js.includes(s));
console.log(
  leaked.length === 0
    ? `  sentinels absent from wilayas-only: ${COMMUNE_ONLY_SENTINELS.join(", ")}  OK`
    : `  COMMUNE DATA LEAKED into wilayas-only: ${leaked.join(", ")}`,
);
for (const s of leaked) failures.push(`commune data leaked into wilayas-only: found "${s}"`);

const dairaLeaked = DAIRA_ONLY_SENTINELS.filter((s) => only.js.includes(s));
console.log(
  dairaLeaked.length === 0
    ? `  sentinels absent from wilayas-only: ${DAIRA_ONLY_SENTINELS.join(", ")}  OK`
    : `  DAIRA DATA LEAKED into wilayas-only: ${dairaLeaked.join(", ")}`,
);
for (const s of dairaLeaked) failures.push(`daira data leaked into wilayas-only: found "${s}"`);

const datasetLeaked = DATASET_ONLY_SENTINELS.filter((s) => only.js.includes(s));
console.log(
  datasetLeaked.length === 0
    ? `  createDataset absent from wilayas-only: ${String(DATASET_ONLY_SENTINELS.length)} sentinels  OK`
    : `  CUSTOMIZABILITY CODE LEAKED into wilayas-only: ${datasetLeaked.join(", ")}`,
);
for (const s of datasetLeaked) {
  failures.push(
    `createDataset / formatName code leaked into wilayas-only: found "${s}". The ` +
      "subpath entries must not import src/dataset.ts at all.",
  );
}

// --- Entry C: the same function, imported from the root ---------------------
//
// Identical assertions to entry A, and deliberately not folded into a loop with
// it: when this one fails it is usually for a different reason -- something in
// `api.ts` reaching the commune array -- and a shared failure message would send
// the next reader to the wrong module.

const root = build("root-wilayas-only");
const rootWithin = root.gzip < ROOT_ONLY_CEILING && root.gzip > WILAYAS_ONLY_FLOOR;
console.log(
  `  root getWilayas bundle: ${String(root.gzip)} B gzip ` +
    `(floor ${String(WILAYAS_ONLY_FLOOR)}, ceiling ${String(ROOT_ONLY_CEILING)})  ` +
    `${rootWithin ? "OK" : "OUT OF RANGE"}`,
);
if (root.gzip >= ROOT_ONLY_CEILING) {
  failures.push(
    `importing { getWilayas } from the package ROOT is ${String(root.gzip)} B gzip, over the ` +
      `${String(ROOT_ONLY_CEILING)} B ceiling. Something in the graph reachable from ` +
      `\`getWilayas\` is naming the commune or daira array again -- most likely a module-scope ` +
      `statement, which runs on import and which no bundler may drop, however \`readonly\` the ` +
      `binding looks. \`Object.freeze(COMMUNES)\` at module scope in \`api.ts\` is how this ` +
      `cost 64 kB through v1 and v2.`,
  );
}
if (root.gzip <= WILAYAS_ONLY_FLOOR) {
  failures.push(
    `the root getWilayas bundle is only ${String(root.gzip)} B gzip, under the ` +
      `${String(WILAYAS_ONLY_FLOOR)} B floor -- the 69 wilaya records cannot be in there.`,
  );
}

const rootAbsent = WILAYA_PRESENT_SENTINELS.filter((w) => !root.js.includes(w));
console.log(
  rootAbsent.length === 0
    ? `  wilaya data present in root bundle: ${WILAYA_PRESENT_SENTINELS.join(", ")}  OK`
    : `  WILAYA DATA MISSING from root bundle: ${rootAbsent.join(", ")}`,
);
for (const w of rootAbsent) {
  failures.push(
    `the root getWilayas bundle does not contain "${w}", so it is not carrying the ` +
      "wilaya records at all. The absence check below proves nothing until this passes.",
  );
}

const rootLeaked = COMMUNE_ONLY_SENTINELS.filter((s) => root.js.includes(s));
console.log(
  rootLeaked.length === 0
    ? `  sentinels absent from root bundle: ${COMMUNE_ONLY_SENTINELS.join(", ")}  OK`
    : `  COMMUNE DATA LEAKED into root bundle: ${rootLeaked.join(", ")}`,
);
for (const s of rootLeaked)
  failures.push(`commune data leaked into the root getWilayas bundle: found "${s}"`);

const rootDairaLeaked = DAIRA_ONLY_SENTINELS.filter((s) => root.js.includes(s));
console.log(
  rootDairaLeaked.length === 0
    ? `  sentinels absent from root bundle: ${DAIRA_ONLY_SENTINELS.join(", ")}  OK`
    : `  DAIRA DATA LEAKED into root bundle: ${rootDairaLeaked.join(", ")}`,
);
for (const s of rootDairaLeaked) {
  // The daira array is a fifth the size of the commune one, so the byte ceiling
  // alone can miss it. This is the check that names it.
  failures.push(`daira data leaked into the root getWilayas bundle: found "${s}"`);
}

// THE acceptance criterion for ADR-028: a consumer who never calls
// `createDataset` pays zero bytes for it. `createDataset` is exported from the
// root and reaches every accessor in `api.ts` plus the whole of `search.ts`, so
// this is the one entry where it could plausibly be dragged in -- and the byte
// ceiling above cannot see it, because the feature is a few hundred bytes of
// code against a 3.7 kB bundle. This check is what names it.
const rootDatasetLeaked = DATASET_ONLY_SENTINELS.filter((s) => root.js.includes(s));
console.log(
  rootDatasetLeaked.length === 0
    ? `  createDataset absent from root bundle: ${String(DATASET_ONLY_SENTINELS.length)} sentinels  OK`
    : `  CUSTOMIZABILITY CODE LEAKED into root bundle: ${rootDatasetLeaked.join(", ")}`,
);
for (const s of rootDatasetLeaked) {
  failures.push(
    `createDataset / formatName code leaked into the root getWilayas bundle: found "${s}". ` +
      "Something made `src/dataset.ts` unshakeable -- most likely a module-scope statement " +
      "in it, or a module it imports now naming it from one. The feature then costs every " +
      "consumer who never heard of it, which ADR-028 says it must not.",
  );
}

// --- Entry B: the control ---------------------------------------------------

const full = build("full");
const missing = [
  ...COMMUNE_ONLY_SENTINELS,
  ...DAIRA_ONLY_SENTINELS,
  // The control for assertion 6. Without this, deleting the `TypeError` that
  // holds a sentinel -- or deleting `createDataset` outright -- would make every
  // absence check above pass for the wrong reason.
  ...DATASET_ONLY_SENTINELS,
].filter((s) => !full.js.includes(s));
console.log(
  missing.length === 0
    ? `  sentinels present in full control (${String(full.gzip)} B gzip)  OK`
    : `  CONTROL IS DEAD — full bundle is missing: ${missing.join(", ")}`,
);
for (const s of missing) {
  failures.push(
    `the full-API control does not contain "${s}", so the absence check above ` +
      `proves nothing. Fix the control before trusting any result from this script.`,
  );
}

const ratio = (full.gzip / only.gzip).toFixed(1);
const rootRatio = (full.gzip / root.gzip).toFixed(1);
console.log(`\n  wilayas-only is ${ratio}x smaller than the full API bundle.`);
console.log(`  root getWilayas is ${rootRatio}x smaller than the full API bundle.`);

if (failures.length > 0) {
  console.error(`\n✗ tree-shaking proof failed:\n  - ${failures.join("\n  - ")}`);
  process.exitCode = 1;
} else {
  console.log("\n✓ tree-shaking proof passed");
}
