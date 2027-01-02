/**
 * The `asOf: "58"` views that need the daira and commune arrays.
 *
 * ── Why this is a separate module ─────────────────────────────────────────
 *
 * `asof.ts` used to hold all five structures, and imported `COMMUNES` and
 * `DAIRAS` at its top to do it. That made the 1541-commune array reachable from
 * **`getWilayas`**, because `api.ts` imports `wantsLegacyView` from the same
 * module — an option check that reads one property of its argument and touches
 * no data at all. A module graph does not care that the call is conditional:
 * importing one binding pulls in every top-level import of the module that
 * declares it. The measured cost was `import { getWilayas }` from the root
 * costing 64 kB instead of the ~2.4 kB of wilaya data it actually uses.
 *
 * So the split is by DATA DEPENDENCY, not by topic:
 *
 * - `asof.ts` keeps the option check and the two wilaya-level views. Its
 *   heaviest import is `wilayaList()` — 69 records.
 * - this module keeps the three views that genuinely need 558 daïras or 1541
 *   communes, and nothing imports it unless it asks for one of them.
 *
 * `getWilayas({ asOf: "58" })` therefore stays fully supported and still costs a
 * caller who never passes `asOf` nothing. What changed is that it no longer
 * costs the caller who never asks for a commune.
 *
 * Every invariant documented in `asof.ts` applies here unchanged — ids and
 * postal codes never move across `asOf`, daïras are never merged, and the gate
 * runs before even the cache is consulted.
 */

import { communeRecords } from "./generated/communes";
import { dairaRecords } from "./generated/dairas";
import { assertMappingAvailable, legacyOf } from "./asof";

import type { Commune, Daira } from "./types";

// ---------------------------------------------------------------------------
// 3. dairas58 — all 558 daïras, re-attributed
// ---------------------------------------------------------------------------

let dairas58Value: readonly Daira[] | undefined;

/**
 * All **558** daïras in dataset order, with the wilaya attribution of every
 * daïra under `59`..`69` rewritten to its mère.
 *
 * The count is 558 in both views. A daïra whose wilaya is unchanged is handed
 * back as the **same object** the default path returns — no copy, and
 * `getDairas()[i] === getDairas({ asOf: "58" })[i]` for the 1–58 rows.
 *
 * @returns All 558 daïras, frozen.
 * @throws {ReformMappingUnavailableError} while the mapping is unfilled.
 */
export function dairas58(): readonly Daira[] {
  assertMappingAvailable();
  if (dairas58Value === undefined) {
    const out: Daira[] = [];
    // No widening step any more. `DAIRAS` used to be an `as const` tuple of 558
    // distinct literal object types and spreading that union directly made tsc
    // give up with TS2590 ("union type too complex to represent"), so every
    // record had to be assigned to a `Daira` first. `dairaRecords()` returns
    // `readonly Daira[]` outright — one of the quieter wins of the row encoding.
    for (const d of dairaRecords()) {
      const parent = legacyOf(d.wilaya);
      out.push(parent === d.wilaya ? d : { ...d, wilaya: parent });
    }
    dairas58Value = Object.freeze(out);
  }
  return dairas58Value;
}

// ---------------------------------------------------------------------------
// 4. communes58 — all 1541 communes, re-attributed
// ---------------------------------------------------------------------------

let communes58Value: readonly Commune[] | undefined;

/**
 * All **1541** communes in dataset order, with the wilaya attribution of every
 * commune under `59`..`69` rewritten to its mère.
 *
 * This is the requirement that makes `asOf` worth having: a commune in wilaya
 * 59 Aflou must resolve to its mère so a 2026 shipping label prints the wilaya
 * the postal service still routes on. `id` and `postalCode` are untouched.
 *
 * @returns All 1541 communes, frozen.
 * @throws {ReformMappingUnavailableError} while the mapping is unfilled.
 */
export function communes58(): readonly Commune[] {
  assertMappingAvailable();
  if (communes58Value === undefined) {
    const out: Commune[] = [];
    for (const c of communeRecords()) {
      const parent = legacyOf(c.wilaya);
      out.push(parent === c.wilaya ? c : { ...c, wilaya: parent });
    }
    communes58Value = Object.freeze(out);
  }
  return communes58Value;
}

// ---------------------------------------------------------------------------
// 5. commune58Index — commune id → the re-attributed commune
// ---------------------------------------------------------------------------

let commune58Index: Map<string, Commune> | undefined;

/**
 * Commune id → the pre-reform commune record.
 *
 * Keyed on the **same ids** as the default view — ids do not move with `asOf`.
 *
 * @returns The 1541-entry pre-reform commune index.
 * @throws {ReformMappingUnavailableError} while the mapping is unfilled.
 */
function commune58Idx(): Map<string, Commune> {
  if (commune58Index === undefined) {
    const m = new Map<string, Commune>();
    for (const c of communes58()) m.set(c.id, c);
    commune58Index = m;
  }
  return commune58Index;
}

/**
 * One commune by id, attributed to its pre-reform wilaya.
 *
 * @param id - A commune id, e.g. `"19-ain-azel-ain-lahdjar"`. Identical to the
 *   id in the default view.
 * @returns The commune with the pre-reform wilaya attribution, or `undefined`.
 * @throws {ReformMappingUnavailableError} while the mapping is unfilled.
 */
export function commune58(id: string): Commune | undefined {
  assertMappingAvailable();
  return commune58Idx().get(id);
}

// ---------------------------------------------------------------------------
// Debug hook
// ---------------------------------------------------------------------------

/**
 * Which of the three record-level lazy structures have been built.
 *
 * Split out of `__asOfState` for the same reason the module was: a single hook
 * reporting all five flags would have to import this module from `asof.ts`,
 * re-linking the commune array to `getWilayas` and undoing the fix. The
 * import-purity test merges both hooks.
 *
 * **Exported from this module only — never from `index.ts`.**
 *
 * @returns A flag per structure: `dairas`, `communes`, `communeIndex`.
 *
 * @since 3.0.0
 */
export function __asOfRecordsState(): Record<string, boolean> {
  return {
    dairas: dairas58Value !== undefined,
    communes: communes58Value !== undefined,
    communeIndex: commune58Index !== undefined,
  };
}
