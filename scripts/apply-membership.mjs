// Move the fourteen misplaced communes into the wilaya Loi 26-06 puts them in.
//
// WHY A SEPARATE SCRIPT, AND WHY A LEDGER
//
// Same reason as apply-corrections.mjs and apply-renumbering.mjs:
// `data/algeria.json` is both the hand-edited source of truth AND a published
// artifact read straight off jsDelivr, so a repair held only in the generator
// would leave the packages right and the raw JSON wrong.
//
// WHAT WENT WRONG, AND WHY NOTHING CAUGHT IT
//
// Fourteen communes sat in the wrong wilaya, in two PERFECTLY BALANCED swaps:
// four communes traded between 28 M'Sila and 68 Bou Saada, three between
// 32 El Bayadh and 69 El Abiodh Sidi Cheikh. Balanced means every count this
// repository asserts stayed correct: each of the four wilayas held exactly the
// number of communes its article in the law states, the national total stayed
// 1541, and `shared/validate.py` reported "all counts consistent". Cardinality
// cannot detect a swap. Only comparing the NAMES against the law's own lists
// can, which is what data/raw/commune-membership-corrections.json records.
//
// Run: node scripts/apply-membership.mjs [--check]
//   (no flag)  apply the moves and rewrite data/algeria.json
//   --check    report what would change, write nothing, exit 1 if anything would
//
// IDEMPOTENT. A row whose commune already sits in its `to` wilaya is skipped.
// Re-ordering rows in the ledger is NOT a no-op, though: a moved commune is
// appended to its destination daira and a new daira is pushed onto the wilaya,
// so row order decides document order, and therefore `shared/fixtures/ids.json`
// and the dataset snapshot. Harmless, but it shows up as a large diff.
//
// WHAT THE GATES BELOW DO NOT PROVE. Gate 1 checks that the LEDGER is balanced.
// Gate 2 checks the resulting per-wilaya counts against the figures stated in
// the law's own articles. A ledger that swaps the WRONG four communes between 28
// and 68 satisfies both exactly -- that is by construction the class of error
// that made this script necessary. Name-level truth lives in
// `shared/fixtures/loi-26-06-membership.json` and is asserted by
// `tests/law-membership.test.ts`, a separate artifact run by a separate command.
// These gates catch a malformed or half-applied ledger; they do not and cannot
// tell you the ledger names the right communes.
//
// THE DAIRA LAYER IS A CONSEQUENCE HERE, NOT A CHOICE. Loi 26-06 defines
// wilaya -> commune and says nothing about daïras; this project's daïra layer
// comes from the pre-2025 structure. So each commune carries its daïra name with
// it. Where that empties a daïra on one side and matches an existing daïra of the
// same name on the other, the two entries become one -- which is why the daïra
// total falls from 566 to 558. Those eight entries were double-counted precisely
// BECAUSE of the misplacement: a daïra appears once per wilaya it has communes
// in, and these four daïras never straddled a boundary in the first place.

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = "data/algeria.json";
const LEDGER = "data/raw/commune-membership-corrections.json";

const checkOnly = process.argv.slice(2).includes("--check");
const read = (p) => readFileSync(join(ROOT, p), "utf8");

const doc = JSON.parse(read(SOURCE));
const ledger = JSON.parse(read(LEDGER));
const { moves, expectedAfter, source } = ledger;

const problems = [];
const planned = [];
const alreadyDone = [];

const wilayaOf = (code) => doc.wilayas.find((w) => w.wilaya_num === code);

/** Locate a commune by name across the whole document. Must be unambiguous. */
function locate(name) {
  const found = [];
  for (const wilaya of doc.wilayas) {
    for (const daira of wilaya.dairas) {
      const index = daira.communes.findIndex((c) => c.nom_fr === name);
      if (index >= 0) found.push({ wilaya, daira, index });
    }
  }
  return found;
}

// --- Gate 1: every swap must be balanced ------------------------------------
//
// An unbalanced ledger would change a wilaya's commune count, and the law states
// that count explicitly. Checked before anything moves.
{
  // A duplicated row is caught here rather than later: today it happens to trip
  // the net check, but only because the duplicate is unpaired. Two duplicated
  // rows in opposite directions would balance and slip through.
  const seen = new Set();
  for (const m of moves) {
    if (seen.has(m.commune)) problems.push(`ledger names "${m.commune}" more than once`);
    seen.add(m.commune);
  }

  const net = new Map();
  for (const m of moves) {
    net.set(m.from, (net.get(m.from) ?? 0) - 1);
    net.set(m.to, (net.get(m.to) ?? 0) + 1);
  }
  for (const [code, delta] of net) {
    if (delta !== 0)
      problems.push(`ledger is unbalanced: wilaya ${code} nets ${delta > 0 ? "+" : ""}${delta}`);
  }
}

for (const move of moves) {
  const hits = locate(move.commune);
  if (hits.length !== 1) {
    problems.push(
      `${SOURCE}: "${move.commune}" matches ${hits.length} communes, expected exactly 1`,
    );
    continue;
  }
  const hit = hits[0];
  if (hit.wilaya.wilaya_num === move.to) {
    alreadyDone.push(`${move.commune} is already in ${move.to}`);
    continue;
  }
  if (hit.wilaya.wilaya_num !== move.from) {
    problems.push(
      `${SOURCE}: "${move.commune}" is in wilaya ${hit.wilaya.wilaya_num}, ledger expected ${move.from} (or ${move.to} if applied)`,
    );
    continue;
  }
  if (!wilayaOf(move.to)) {
    problems.push(`${SOURCE}: destination wilaya ${move.to} does not exist`);
    continue;
  }
  planned.push({ move, hit });
}

if (problems.length > 0) {
  for (const p of problems) console.error(p);
  console.error(`apply-membership: ${problems.length} problem(s) — nothing was written`);
  process.exitCode = 1;
} else if (planned.length === 0) {
  console.log(`apply-membership: nothing to do — all ${moves.length} moves already applied`);
} else if (checkOnly) {
  for (const { move } of planned) {
    console.log(
      `would move ${move.commune} : ${move.from} -> ${move.to}  (${move.article} item ${move.item})`,
    );
  }
  console.error(`apply-membership --check: ${planned.length} move(s) outstanding`);
  process.exitCode = 1;
} else {
  // Set if a row turns out to be unapplicable once mutation has begun. The loop
  // stops and the write is skipped: a half-applied set of moves on disk is worse
  // than none, because the next --check would report "nothing outstanding".
  let aborted = false;

  for (const { move } of planned) {
    // RE-LOCATE, rather than reusing the index found during planning. Three of
    // these fourteen communes share a daïra (El Houamed, Khoubana and M'cif all
    // sit in daïra Khoubana of 28), so the first splice shifts the indices of the
    // others and a stale index removes the wrong element -- which duplicates one
    // commune and loses another while keeping the total plausible. Gate 2 caught
    // exactly that during development: 1545 communes instead of 1541.
    const hits = locate(move.commune);
    // Re-verified, not assumed. Planning happened before any mutation, so the
    // only safe thing to carry across is the NAME; everything else is looked up
    // again here. Without this, an earlier row that somehow removed or
    // duplicated this commune surfaces as `hit.daira` of undefined -- a
    // TypeError with no context -- instead of a sentence naming the row.
    if (hits.length !== 1 || hits[0].wilaya.wilaya_num !== move.from) {
      console.error(
        `${SOURCE}: "${move.commune}" was in wilaya ${move.from} when the moves were planned and ` +
          `is now in ${hits.length === 1 ? String(hits[0].wilaya.wilaya_num) : `${hits.length} places`}. ` +
          `An earlier row in the ledger changed it. NOTHING WAS WRITTEN.`,
      );
      process.exitCode = 1;
      aborted = true;
      break;
    }
    const hit = hits[0];
    const [commune] = hit.daira.communes.splice(hit.index, 1);
    const target = wilayaOf(move.to);
    let daira = target.dairas.find((d) => d.nom_fr === hit.daira.nom_fr);
    if (!daira) {
      // Carry the daïra across whole, names included. A new daïra object is only
      // created when the destination has no daïra of that name; otherwise the
      // commune joins the existing one and the split entry disappears.
      daira = {
        nom_ar: hit.daira.nom_ar,
        nom_fr: hit.daira.nom_fr,
        nom_en: hit.daira.nom_en,
        communes: [],
        nb_communes: 0,
      };
      target.dairas.push(daira);
    }
    daira.communes.push(commune);
    console.log(
      `moved ${move.commune} : ${move.from} -> ${move.to}  (${move.article} item ${move.item})`,
    );
  }

  // Drop daïras the moves emptied, then recompute every denormalized counter.
  let dairaTotal = 0;
  let communeTotal = 0;
  for (const wilaya of doc.wilayas) {
    wilaya.dairas = wilaya.dairas.filter((d) => d.communes.length > 0);
    for (const daira of wilaya.dairas) daira.nb_communes = daira.communes.length;
    wilaya.nb_dairas = wilaya.dairas.length;
    wilaya.nb_communes = wilaya.dairas.reduce((n, d) => n + d.communes.length, 0);
    dairaTotal += wilaya.nb_dairas;
    communeTotal += wilaya.nb_communes;
  }
  doc.nb_dairas = dairaTotal;
  doc.nb_communes = communeTotal;

  // --- Gate 2: the result must be what the law states ------------------------
  const after = [];
  for (const [code, expected] of Object.entries(expectedAfter)) {
    if (code.startsWith("$") || code.endsWith("Note")) continue;
    if (code === "dairaTotal") {
      if (dairaTotal !== expected)
        after.push(`daira total is ${dairaTotal}, ledger expects ${expected}`);
      continue;
    }
    const wilaya = wilayaOf(Number(code));
    if (wilaya.nb_communes !== expected) {
      after.push(`wilaya ${code} holds ${wilaya.nb_communes} communes, the law states ${expected}`);
    }
  }
  if (communeTotal !== 1541) after.push(`commune total is ${communeTotal}, expected 1541`);
  if (aborted) {
    console.error("apply-membership: aborted part-way — NOTHING WAS WRITTEN");
  } else if (after.length > 0) {
    for (const a of after) console.error(a);
    console.error("apply-membership: post-conditions failed — NOTHING WAS WRITTEN");
    process.exitCode = 1;
  } else {
    writeFileSync(join(ROOT, SOURCE), JSON.stringify(doc, null, 2) + "\n", "utf8");
    console.log(`apply-membership: ${planned.length} move(s) applied to ${SOURCE}`);
    console.log(`  counts now: 69 wilayas, ${dairaTotal} dairas, ${communeTotal} communes`);
    console.log(`source: ${source}`);
    console.log(`next: node scripts/apply-corrections.mjs --check && pnpm build:data`);
  }
}

if (alreadyDone.length > 0 && !checkOnly) console.log(`(${alreadyDone.length} already in place)`);
