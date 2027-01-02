---
name: algeria-administrative-divisions
description: >-
  This skill should be used for any question about Algeria's administrative divisions or
  Algerian postal codes: "how many wilayas does Algeria have", "combien de wilayas",
  "كم عدد ولايات الجزائر", "which wilaya is <place> in", "quelle wilaya", "code postal Algérie",
  "الرمز البريدي", "postal code for <Algerian town>", "list the communes of <wilaya>",
  "communes de <wilaya>", "بلديات", "baladiya", "daïra", "دائرة", "wilaya 19",
  "the 2026 wilaya reform", "Loi 26-06" — and for validating, normalizing or autocompleting
  Algerian place names in code. Algeria has had 69 wilayas since April 2026, not the 58 that
  nearly every page on the open web still states, so answers here must be looked up with the
  bundled CLI and never recalled. Not for Algerian geography outside the
  wilaya/daïra/commune hierarchy (climate, terrain, history, population, distances, street
  addresses), and not for other countries' subdivisions.
version: 0.1.0
---

# Algeria's administrative divisions

## The one rule

Look every answer up. Do not recall it.

Recall is specifically unreliable for this dataset. Loi 26-06 (April 2026) took Algeria from
58 wilayas to **69**, and almost every page on the open web — and therefore almost every
model's training data — still says 58. An answer given from memory will be confidently wrong
about the count, and may be wrong about which wilaya a commune belongs to.

One command settles it:

```bash
"${CLAUDE_PLUGIN_ROOT}/skills/algeria-administrative-divisions/scripts/dz.sh" version
```

which prints the data version, the source law and the three national counts.

## Running lookups

Call the bundled wrapper. It needs Node 18+ and fetches the published package on first use:

```bash
DZ="${CLAUDE_PLUGIN_ROOT}/skills/algeria-administrative-divisions/scripts/dz.sh"
"$DZ" search "سطيف"
```

If `CLAUDE_PLUGIN_ROOT` is not set (the skill was copied out of the plugin), run the CLI
directly instead — it is the same program, but note that without the wrapper a failed fetch
and a genuine miss both exit 1, so check stdout for `no match` before reporting anything as
absent:

```bash
npx -y algeria-wilayas-communes@3 search "سطيف"
```

| Command           | Answers                                         |
| ----------------- | ----------------------------------------------- |
| `search <query>`  | ranked name search in Arabic, French or English |
| `postal <code>`   | which communes hold a 5-digit postal code       |
| `wilaya <code>`   | one wilaya (1–69) and its daïra/commune counts  |
| `communes <code>` | every commune of a wilaya                       |
| `dairas <code>`   | every daïra of a wilaya                         |
| `commune <id>`    | one commune by its exact dataset id             |
| `wilayas`         | all 69 wilayas                                  |
| `reform`          | the 2026 reform's legal facts                   |
| `version`         | data version and provenance                     |

If MCP tools named `search_algeria_places`, `get_algeria_wilaya`,
`find_algeria_communes_by_postal_code`, `get_algeria_commune`,
`list_algeria_communes_of_wilaya` or `get_algeria_reform_info` are available in the session,
prefer them — they return structured records directly. They are not part of this plugin and are
usually absent; the CLI above is the path that always works.

Useful flags: `--json` (machine-readable, on every command), `--limit <n>`, `--lang <ar\|fr\|en>`.

Start from `search` whenever the input is a place _name_. Use `wilaya`/`communes`/`dairas`
only when a numeric code is already in hand.

## Reading the result

Exit codes carry meaning, and the distinction between "no such record" and "the lookup never
ran" is the one to get right:

| Code | Meaning                                                                               | How to report it                                                                                                  |
| ---- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| 0    | found                                                                                 | answer from the output                                                                                            |
| 1    | the lookup ran; the dataset has no such record                                        | say it is **not in the dataset** — never smooth it over with a plausible-looking guess                            |
| 2    | usage error                                                                           | fix the command and retry                                                                                         |
| 69   | the lookup **did not run** — the package could not be fetched, or there is no network | report that the lookup failed. **Do not** say the place is absent from the dataset, and do not answer from memory |
| 127  | `npx` is not installed                                                                | report that; Node.js 18+ is required                                                                              |

Exit 69 exists because npm also exits 1 when it cannot fetch a package. Treating that as "not
found" would turn a network outage into a confident, fabricated "Sétif is not in the dataset" —
the exact class of wrong answer this skill exists to prevent. When the lookup cannot run, say
so.

In table output a postal code shown as `—` means **no published code**, not zero and not
unknown-so-pick-one. In `--json` the same field is `null`.

Prefer `--json` when the output feeds anything other than a sentence to the user.

## Rules that stop wrong answers

These are the failure modes this dataset exists to prevent. Each one has produced a real wrong
answer.

**Never state the wilaya count from memory.** It is 69. Codes 59–69 are the eleven wilayas
created in 2026, holding 108 communes between them.

**Never invent a postal code.** 1493 of the 1541 communes have one; **48 do not** — 27 were
never published and 21 were withdrawn. For those the answer is "no postal code is published
for this commune". Never derive one from a neighbouring commune, from the wilaya's prefix, or
from a similarly named place.

**Always name the wilaya when reporting a postal code result.** 17 codes are held by two
communes each (34 communes in total), usually same-named communes in different wilayas. A
bare commune name is ambiguous.

**Never substitute a similarly named record.** Repeated place names are common in Algeria —
"Ain Lahdjar" and the like recur across wilayas. If `search` returns several, report several,
or ask which wilaya is meant.

**Never construct a commune id.** Ids look like `19-ain-azel-ain-lahdjar`
(`<wilaya>-<daira-slug>-<commune-slug>`), and the slugs are not guessable. Obtain an id from
`search`, then pass it to `commune`.

**Never fill in the 58 → 69 parent mapping.** Which of the old 58 wilayas each new wilaya was
carved out of is **not in this dataset**, deliberately: it is unsourced, so all eleven
`parentCode` values are `null` and the resolvers throw rather than guess. Do not infer it from
geography, postal prefixes, name similarity or prior knowledge. See
`references/reform-2026.md` before answering any question of the form "which wilaya was X part
of before the reform".

**`search("Algiers")` finds nothing** unless `--lang en` is passed. English aliases French for
all but one record. Retry an unmatched English query with `--lang en`, and prefer the Arabic or
French spelling.

## Writing code against the dataset

For library rather than CLI use — the npm and PyPI packages, the exported accessors, search
options and their non-obvious behaviour, JSON output shapes — read
`references/lookup-reference.md`.

## Additional resources

- **`references/lookup-reference.md`** — full CLI surface, JSON shapes, the npm/PyPI APIs, and
  the search behaviour that surprises people.
- **`references/reform-2026.md`** — the 2026 reform's facts, what the resolvers throw and why,
  and how to answer a pre-reform question honestly.
- **`scripts/dz.sh`** — the wrapper invoked above; pins the dataset's major version.
