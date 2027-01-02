# Lookup reference — CLI, output shapes and the packages

Counts as of data version **3.0.0**, verified **2027-01-02**, from
_Loi 26-06 du 4 avril 2026, JO n°25; décret présidentiel 26-206 du 25 mai 2026, JO n°40_:
**69** wilayas, **558** daïras, **1541** communes; **1493** communes with a postal code and
**48** without.

## CLI

```bash
DZ="${CLAUDE_PLUGIN_ROOT}/skills/algeria-administrative-divisions/scripts/dz.sh"
# or, outside the plugin:  npx -y algeria-wilayas-communes@3 <command>
```

| Command    | Argument     | Notes                                             |
| ---------- | ------------ | ------------------------------------------------- |
| `search`   | query string | ranked; accepts Arabic with or without diacritics |
| `postal`   | 5-digit code | may return more than one commune                  |
| `wilaya`   | code 1–69    |                                                   |
| `communes` | code 1–69    |                                                   |
| `dairas`   | code 1–69    |                                                   |
| `commune`  | exact id     | ids are not guessable; get one from `search`      |
| `wilayas`  | —            | all 69                                            |
| `reform`   | —            | legal facts; see `reform-2026.md`                 |
| `version`  | —            | data version and provenance                       |

Flags: `--json`, `--limit <n>` (search, default 20), `--lang <ar|fr|en>`, `-h`/`--help`.

Exit codes: **0** found, **1** not found, **2** usage error, **69** the lookup did not run
(fetch failure or no network), **127** `npx` missing. Treat exit 1 as the answer "not in the
dataset"; treat 69 and 127 as "the lookup failed", never as an absent record. The CLI prints
`no match` on stdout for a genuine miss, which is how a miss is told apart from a failure.

### Verified examples

```
$ dz.sh wilaya 19
19  Setif / سطيف / Setif
20 daïras, 60 communes

$ dz.sh postal 19018
19-ain-azel-ain-lahdjar  Ain Lahdjar  عين الحجر  19018

$ dz.sh search "سطيف" --limit 3
wilaya   Setif   سطيف   Setif           1.00
daira    Setif   سطيف   Setif           1.00
commune  Setif   سطيف   Setif    19000  1.00

$ dz.sh commune 04-souk-naamane-ouled-zouai
04-souk-naamane-ouled-zouai  Ouled Zouai  أولاد زواي  —
```

The trailing `—` is a commune with **no published postal code**. In `--json` it is `null`.

## JSON shapes

```jsonc
// wilaya (codes 1–58)
{"code":19,"name":{"ar":"سطيف","fr":"Setif","en":"Setif"},
 "dairaCount":20,"communeCount":60,"codeText":"19"}

// wilaya (codes 59–69) — adds parentWilaya, always null; see reform-2026.md
{"code":59,"name":{"ar":"أفلو","fr":"Aflou","en":"Aflou"},
 "dairaCount":5,"communeCount":12,"codeText":"59","parentWilaya":null}

// daira
{"id":"19-salah-bey","wilaya":19,
 "name":{"ar":"صالح باي","fr":"Salah Bey","en":"Salah Bey"},"communeCount":5}

// commune
{"id":"19-ain-azel-ain-lahdjar","wilaya":19,"daira":"19-ain-azel",
 "name":{"ar":"عين الحجر","fr":"Ain Lahdjar","en":"Ain Lahdjar"},"postalCode":"19018"}
```

`codeText` is the zero-padded form (`"09"`, `"19"`); `code` is the number. Use `codeText` when
displaying a code and `code` when comparing one.

## Postal codes, precisely

- 1493 communes carry a code; **48 do not** — 27 were never published, 21 were withdrawn.
- 1476 distinct codes exist. **17 of them are held by two communes each** (34 communes in
  total); no code is held by three. Always report the wilaya alongside a postal-code result.
- A code is a 5-digit **string**, not a number: `"05000"` loses its leading zero as an integer.
- The 48 missing ones are shipped as a list, `COMMUNES_MISSING_POSTAL_CODE`, so a consumer
  needing complete coverage can see exactly which rows to handle. None may ever be filled by
  guessing from a neighbour or from the wilaya prefix.

## Search behaviour worth knowing

- **`search("Algiers")` returns nothing.** English aliases French, because `name.en` differs
  from `name.fr` for exactly one record in the whole dataset (wilaya 16, _Alger_ / _Algiers_).
  That one override is consulted only when `lang` is exactly `"en"`, so
  `search("Algiers", { lang: "en" })` finds it and the bare call does not.
- **`limit` is not a top-N.** It short-circuits the scan rather than slicing the end, and within
  a single score tier matches are collected in key order and sorted afterwards. `search("ain")`
  returns 20 rows scoring 0.775 … 0.7333 while `search("ain", { limit: 5000 })` returns 177 and
  shows that 13 records scoring 0.775 were displaced. For a genuine top-N, pass a large `limit`
  and slice the result. The cost is a full tier scan (~2.3 µs versus ~72 µs).
- Fuzzy matching is **opt-in** via `fuzzy: true`.
- Other options: `wilaya` (restrict to one wilaya), `kinds` (`wilaya`/`daira`/`commune`),
  `fields`, `boost`, `threshold`.
- Each result carries its parent wilaya and a `matched` language, so an ambiguous name can be
  disambiguated without a second call.

## Packages

**npm** — `algeria-wilayas-communes` (3.0.0), zero runtime dependencies, ESM + CJS, works
unchanged in Node, the browser, Workers, Deno and Bun.

```ts
import {
  getWilaya,
  findByPostalCode,
  search,
  REFORM,
  WILAYA_COUNT,
} from "algeria-wilayas-communes";
```

Accessors: `getWilayas`, `getWilaya`, `getDairas`, `getDaira`, `getDairasOfWilaya`,
`getCommunes`, `getCommune`, `getCommunesOfWilaya`, `findByPostalCode`, `findCommunesByName`,
and `byWilaya(code)` for the whole wilaya → daïras → communes tree in one call.
Guards: `isWilayaCode`, `isPostalCode`, `assertWilayaCode`.
Constants: `WILAYA_COUNT`, `DAIRA_COUNT`, `COMMUNE_COUNT`, `POSTAL_CODE_COUNT`,
`MISSING_POSTAL_CODE_COUNT`, `DATA_VERSION`, `LAST_VERIFIED`, `SOURCE_LAW`.
Reform: `REFORM`, `ReformMappingUnavailableError`, `resolveLegacyWilaya`,
`resolveCurrentWilaya` — the last two throw; see `reform-2026.md`.
Also: `createDataset`, `formatName`, `COMMUNES_MISSING_POSTAL_CODE`,
`isCommuneMissingPostalCode`.

Subpath entries keep bundles small: `algeria-wilayas-communes/wilayas`, `/dairas`, `/communes`,
`/zod`, `/legacy`. Import from the narrowest one that works — importing an accessor from the
root pulls in more than the wilaya tier alone.

There is **no default export**. `import dz from "algeria-wilayas-communes"` fails at ESM link
time, deliberately: v1 had one, and a silent fall-through would hand back objects whose
`.nom_fr` reads `undefined`.

**PyPI** — `algeria-wilayas-communes` (3.0.0), frozen dataclasses, fully typed, zero
dependencies. Same surface in `snake_case`: `get_wilaya`, `find_by_postal_code`, `search`,
`create_dataset`, `resolve_legacy_wilaya`, `REFORM`, `WILAYA_COUNT`, and
`ReformMappingUnavailableError`.

The npm and PyPI releases are published from the same commit on the same tag, so a given
version of each holds the same 1541 records.

**MCP server** — `algeria-wilayas-communes-mcp` exposes six tools over stdio. It is **not yet
published to npm**; see the plugin README for how to wire it up once it is.
