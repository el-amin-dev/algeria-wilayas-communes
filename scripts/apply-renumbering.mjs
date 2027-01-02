// Apply the wilaya renumbering ledger to data/algeria.json.
//
// WHY THIS EXISTS
//
// Through v1 and v2 this project shipped ten wrong wilaya codes. The eleven new
// wilayas created by Loi 26-06 were paired with the right communes and the right
// names -- every one of the eleven commune counts matches its name exactly -- but
// the INTEGER attached to each pair was permuted against décret présidentiel
// 26-206, which is the only instrument that numbers them. See ADR-023.
//
// This is a source-data repair, not a generator concern, for the same reason
// apply-corrections.mjs is: `data/algeria.json` is both the hand-edited source of
// truth AND a published artifact that jq users and CDN consumers read directly.
// Fixing it only in memory would leave the packages right and the raw JSON on
// jsDelivr wrong, with no error anywhere.
//
// Run: node scripts/apply-renumbering.mjs [--check]
//   (no flag)  apply the renumbering and rewrite data/algeria.json
//   --check    report what would change, write nothing, exit 1 if anything would
//
// IDEMPOTENT. Each row is matched on `nom_fr` and satisfied when that wilaya
// already carries its `to` code, so a second run is a no-op. Matching on the NAME
// and not on `from` is what makes it idempotent: `from` is the state this script
// destroys, and a ledger keyed on it could only ever be applied once.

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = "data/algeria.json";
const LEDGER = "data/raw/wilaya-renumbering.json";

const checkOnly = process.argv.slice(2).includes("--check");
const read = (p) => readFileSync(join(ROOT, p), "utf8");

const originalText = read(SOURCE);
const doc = JSON.parse(originalText);
const { renumbering, source } = JSON.parse(read(LEDGER));

const problems = [];
const planned = [];
const alreadyDone = [];

// --- Gate 1: the ledger must be a bijection over the new-wilaya range --------
//
// Checked before anything is touched. A ledger that maps two wilayas onto one
// code, or leaves a code unclaimed, would silently corrupt the dataset rather
// than fail -- and the corruption would look like valid data.
{
  const froms = renumbering.map((r) => r.from);
  const tos = renumbering.map((r) => r.to);
  const range = Array.from({ length: 11 }, (_, i) => 59 + i);
  const sorted = (xs) => [...xs].sort((a, b) => a - b).join(",");
  if (sorted(froms) !== sorted(range)) {
    problems.push(`ledger "from" codes are not exactly 59..69: ${sorted(froms)}`);
  }
  if (sorted(tos) !== sorted(range)) {
    problems.push(`ledger "to" codes are not exactly 59..69: ${sorted(tos)}`);
  }
}

for (const row of renumbering) {
  const byName = doc.wilayas.filter((w) => w.nom_fr === row.nom_fr);
  if (byName.length !== 1) {
    problems.push(
      `${LEDGER}: "${row.nom_fr}" matches ${byName.length} wilayas in ${SOURCE}, expected exactly 1`,
    );
    continue;
  }
  const wilaya = byName[0];

  // The commune count is the ledger's own cross-check on identity: it is what
  // proves this row names the wilaya the decree names, and not a same-named
  // record. A mismatch means the data moved under the ledger.
  if (wilaya.nb_communes !== row.communes) {
    problems.push(
      `${SOURCE}: "${row.nom_fr}" holds ${wilaya.nb_communes} communes, ledger says ${row.communes}`,
    );
    continue;
  }

  if (wilaya.wilaya_num === row.to) {
    alreadyDone.push(`${row.nom_fr} is already ${row.to}`);
    continue;
  }
  if (wilaya.wilaya_num !== row.from) {
    problems.push(
      `${SOURCE}: "${row.nom_fr}" is wilaya ${wilaya.wilaya_num}, ledger expected ${row.from} (or ${row.to} if already applied)`,
    );
    continue;
  }
  planned.push({ wilaya, row });
}

if (problems.length > 0) {
  for (const p of problems) console.error(p);
  console.error(`apply-renumbering: ${problems.length} problem(s) — nothing was written`);
  process.exitCode = 1;
} else if (planned.length === 0) {
  console.log(`apply-renumbering: nothing to do — all 11 rows already applied`);
} else if (checkOnly) {
  for (const { row } of planned)
    console.log(`would renumber ${row.from} -> ${row.to}  ${row.nom_fr}`);
  console.error(`apply-renumbering --check: ${planned.length} row(s) outstanding`);
  process.exitCode = 1;
} else {
  // One pass, and it is safe for a reason worth stating rather than assuming.
  //
  // The codes genuinely collide mid-flight: Barika takes 60 while El Abiodh Sidi
  // Cheikh still holds it, so between two writes the document carries a
  // duplicate. That is fine here ONLY because `planned` already holds a direct
  // object reference per row, resolved during planning, and those rows were
  // matched on `nom_fr` -- never on `wilaya_num`, the field being overwritten.
  // So no lookup happens after the first write, nothing reads the document
  // between writes, and the file is written once at the end.
  //
  // An earlier comment here claimed two passes. There was only ever one. If you
  // add a read inside this loop -- a lookup, an assertion, a log that resolves a
  // wilaya by code -- it will see the transient duplicate, and you will need the
  // two passes this note used to promise.
  for (const { wilaya, row } of planned) {
    wilaya.wilaya_num = row.to;
    wilaya.code = String(row.to).padStart(2, "0");
    console.log(`renumbered ${row.from} -> ${row.to}  ${row.nom_fr}`);
  }
  // Document order is ascending by wilaya_num everywhere else in this file, and
  // the per-wilaya outputs and every generated id depend on it. A stable sort on
  // the whole array keeps 1..58 exactly where they were.
  doc.wilayas.sort((a, b) => a.wilaya_num - b.wilaya_num);

  writeFileSync(join(ROOT, SOURCE), JSON.stringify(doc, null, 2) + "\n", "utf8");
  console.log(`apply-renumbering: ${planned.length} row(s) applied to ${SOURCE}`);
  console.log(`source: ${source}`);
  console.log(`next: node scripts/apply-corrections.mjs --check && pnpm build:data`);
}

if (alreadyDone.length > 0 && !checkOnly) {
  console.log(`(${alreadyDone.length} row(s) were already in place)`);
}
