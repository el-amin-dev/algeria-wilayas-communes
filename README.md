# Algeria Wilayas, Daïras & Communes 🇩🇿

Up-to-date administrative divisions of **Algeria** — **69 wilayas**, **558 daïras**, and **1541 communes** — reflecting the **2025/2026 reform (Loi 26-06)**. Every name in **Arabic, French, and English**, with **postal codes** where available.

> 🇫🇷 Découpage administratif de l'Algérie à jour : **69 wilayas**, **558 daïras**, **1541 communes** (réforme 2025/2026, Loi 26-06) — noms en arabe / français / anglais avec **codes postaux**, en JSON.
>
> 🇩🇿 التقسيم الإداري للجزائر محدّث: **69 ولاية**، **558 دائرة**، **1541 بلدية** (إصلاح 2025/2026) — الأسماء بالعربية والفرنسية والإنجليزية مع **الرموز البريدية**، بصيغة JSON.

Plain JSON. No framework, no runtime, no lock-in. Use it from **jq, JavaScript/TypeScript, Python, Java**, or anything that reads a file.

[![CI](https://github.com/el-amin-dev/algeria-wilayas-communes/actions/workflows/ci.yml/badge.svg)](https://github.com/el-amin-dev/algeria-wilayas-communes/actions/workflows/ci.yml)
![Wilayas](https://img.shields.io/badge/wilayas-69-brightgreen)
![Communes](https://img.shields.io/badge/communes-1541-brightgreen)
![License](https://img.shields.io/badge/license-CC0--1.0-blue)
![Last verified](https://img.shields.io/badge/verified-2027--01--02-blue)

---

## Why this repo

Most Algeria datasets are stuck on the old **48** or **58** wilayas. After the 2025/2026 reform brought the country to **69 wilayas**, I couldn't find a clean, ready-to-use source that reflected it — so I built one and made it easy to drop into any project.

The nested file `data/algeria.json` is the single source of truth. Everything else is derived from it and checked by CI on every change.

---

## What's inside

| File | What it is |
|------|-----------|
| `data/algeria.json` | Full nested tree: **wilaya → daïra → commune** (source of truth) |
| `data/wilayas.json` | Flat list of the **69 wilayas** |
| `data/dairas.json` | Flat list of the **558 daïras** |
| `data/communes.json` | Flat list of the **1541 communes** (with wilaya + daïra + postal code) |
| `data/by-wilaya/NN.json` | One file per wilaya (`01.json` … `69.json`) — grab just what you need |
| `exports/csv/*.csv` | The same records as **CSV** — wilayas, daïras, communes |
| `exports/sql/*.sql` | **SQL** schema + inserts (SQLite / PostgreSQL / MySQL) |

Every record carries `nom_ar`, `nom_fr`, `nom_en`. Since Algerian place names use the Latin alphabet, `nom_en` matches `nom_fr` for almost every entry — the one real exonym is **Algiers** (Alger).

The CSV and SQL mirrors are deliberately **not** in the npm package — they serve jq users, analysts and anyone seeding a database, over the repo and jsDelivr. The SQL schema types every code column as `TEXT`, because `05000` is a real postal code and loses its leading zero as an integer.

Machine-readable summary of the dataset, the API surface and the reform facts: **[llms.txt](llms.txt)**, with the complete exported surface of both packages in **[llms-full.txt](llms-full.txt)** and the rules an assistant or coding agent needs in **[AGENTS.md](AGENTS.md)**. Standard dataset descriptors for tooling and crawlers: **[datapackage.json](datapackage.json)** (Frictionless Data) · **[dataset.jsonld](dataset.jsonld)** (schema.org/Dataset).

---

## Use it

**Packages** — both are named `algeria-wilayas-communes` and are published together from the same `v*` tag, so a version number means the same data on npm and on PyPI.

**JavaScript / TypeScript**

```bash
npm install algeria-wilayas-communes
pnpm add algeria-wilayas-communes
yarn add algeria-wilayas-communes
```

```js
import { getWilaya, getCommune, findByPostalCode } from "algeria-wilayas-communes";

getWilaya(19).name.en;                             // "Setif"
getCommune("19-ain-azel-ain-lahdjar").postalCode;  // "19018"
findByPostalCode("19018").length;                  // 1
```

**Python**

```bash
pip install algeria-wilayas-communes
uv add algeria-wilayas-communes
poetry add algeria-wilayas-communes
```

```python
from algeria_wilayas_communes import get_wilaya, get_commune, find_by_postal_code

get_wilaya(19).name.en                              # "Setif"
get_commune("19-ain-azel-ain-lahdjar").postal_code  # "19018"
len(find_by_postal_code("19018"))                   # 1
```

Full API reference: **[npm README](packages/js/README.md)** · **[PyPI README](packages/python/README.md)**.

**Straight from GitHub / CDN** (no install)

```bash
# CDN (jsDelivr)
curl -s https://cdn.jsdelivr.net/gh/el-amin-dev/algeria-wilayas-communes@main/data/wilayas.json | jq '.wilayas | length'
```

**From the terminal** (no install, no project)

```bash
npx algeria-wilayas-communes search "سطيف"
npx algeria-wilayas-communes postal 19018          # → Ain Lahdjar
npx algeria-wilayas-communes wilaya 19             # → 20 daïras, 60 communes
npx algeria-wilayas-communes communes 19 --json | jq '.[].name.fr'
```

Every command takes `--json`, so it pipes into `jq` instead of being screen-scraped. Exit codes are meaningful: **0** found, **1** not found, **2** usage error. `--help` lists everything.

The same nine commands ship in the Python package — `python -m algeria_wilayas_communes`, or the
`algeria-wilayas-communes` console script, in place of `npx algeria-wilayas-communes`. The `--json`
output is not merely equivalent but **byte-identical**, and CI proves it on every command rather
than asserting it here:

```bash
diff <(npx algeria-wilayas-communes postal 19018 --json) \
     <(python -m algeria_wilayas_communes postal 19018 --json)
```

`shared/contract/cli.md` records the two things the two CLIs are allowed to differ on, so a third
cannot be added quietly.

More ready-to-copy commands (lookups by postal code, per-wilaya queries, rebuild, release) live in **[docs/RUNBOOK.md](docs/RUNBOOK.md)**.

---

## Good to know

- **Daïra layer:** wilaya → commune reflects the current 69-wilaya structure; daïra → commune membership comes from the pre-2025 structure regrouped under the new wilayas. Where the reform split a daïra across two wilayas, it appears under each — so the daïra count is **558**, not ~548.
- **No coordinates or GeoJSON**, deliberately for now. The only openly-licensed commune boundaries (geoBoundaries, CC BY-SA 2.0) carry no wilaya attribute, so a join must go through the commune name — and 97 of our communes share a name with another. Matching spatially first removes that ambiguity entirely, but it still covers only 74.5% of wilayas 01–48 and **0% of the eleven new wilayas**, because the upstream wilaya layer is the pre-2019 48-wilaya map. Measure it yourself with `python scripts/geo-feasibility.py`; reasoning in [docs/DECISIONS.md](docs/DECISIONS.md) ADR-020.
- **Postal codes:** 48 of 1541 communes have `code_postal: null` (small communes missing from the reference data). Corrections welcome.
- **Corrected, with citations:** 26 communes shipped a postal code and/or daïra belonging to a same-named commune in another wilaya — a name-collision artifact from the upstream corpus. Each correction is cited in [`data/raw/postal-corrections.json`](data/raw/postal-corrections.json) and enforced by the build. Shared postal codes fell from 38 to 17, and Alger, Oran, Annaba, El Tarf, Tissemsilt and Relizane now report the official daïra counts they previously contradicted. All 26 were then independently re-verified: 0 of 26 daira corrections were refuted. 10 rows remain, all postal-code-only (no id impact) — run `node scripts/audit-postal-attribution.mjs`. Reasoning in [docs/DECISIONS.md](docs/DECISIONS.md) ADR-018.

Spotted something wrong? Please **[open an issue or PR](../../issues/new/choose)** — see [CONTRIBUTING.md](CONTRIBUTING.md). Edit only `data/algeria.json`; CI validates the rest.

---

## Sources

The dataset states its own provenance. `data/algeria.json` carries a `sources` array, verbatim:

```json
["ONS Code Geographique National / Loi 19-12 (2019) / Loi 26-06 (2026)", "othmanus/algeria-cities"]
```

- **ONS *Code Géographique National*** — the official wilaya codes and the administrative hierarchy, under **Loi 19-12** (2019, 48→58) and **Loi 26-06** (58→69).
- **Loi 26-06** was **signed on 4 April 2026** and **published in the *Journal Officiel* n°25 on 5 April 2026**. The two dates are one day apart and are not interchangeable: the law is dated 4 April, the JO issue is dated 5 April.
- **[`othmanus/algeria-cities`](https://github.com/othmanus/algeria-cities)** — the community dataset the daïra→commune membership and the postal codes were cross-referenced against. Named outright rather than folded into "open community datasets", because a dataset that will not name its inputs cannot be audited.

Both packages **export** their provenance, so it can be logged or asserted on rather than looked up: `DATA_VERSION` (`"3.0.0"`), `SOURCE_LAW` (`"Loi 26-06 du 4 avril 2026, JO n°25; décret présidentiel 26-206 du 25 mai 2026, JO n°40"`) and `LAST_VERIFIED` (`"2027-01-02"`) — the date a maintainer last checked the data against the sources above.

Details: **[docs/DATA_PROVENANCE.md](docs/DATA_PROVENANCE.md)** (record-by-record origin) · **[docs/DATA_POLICY.md](docs/DATA_POLICY.md)** (what may and may not be inferred) · **[SUPPORT.md](SUPPORT.md)** (how to report a wrong record) · **[CITATION.cff](CITATION.cff)** (how to cite this dataset).

---

## Questions people actually ask

### How many wilayas does Algeria have?

**69**, since the 2026 reform (**Loi 26-06**). It was 48 until 2019, then 58 under Loi 19-12, and 69 from 2026.

Most of the web still says 58 — including Wikipedia mirrors, OpenStreetMap, and nearly every other Algeria dataset on npm and PyPI. If a source disagrees with 69, it predates April 2026. This dataset is on the current map, and the build fails if the count is ever anything but 69.

### What are the 11 new wilayas in the 2026 reform?

Codes **59–69**, numbered by *décret présidentiel* **26-206** (*JO* n°40, 3 June 2026): **59** Aflou · **60** Barika · **61** El Kantara · **62** Bir El Ater · **63** El Aricha · **64** Ksar Chellala · **65** Ain Oussara · **66** Messaad · **67** Ksar El Boukhari · **68** Bou Saada · **69** El Abiodh Sidi Cheikh. Between them they hold 108 communes.

> ⚠️ **If you used v1 or v2, ten of these codes were wrong.** The names and their commune sets were always right; the number attached to each was permuted. v3.0.0 corrects it against the *Journal Officiel* itself — see [MIGRATION.md](docs/MIGRATION.md) and [ADR-023](docs/DECISIONS.md).

The reform was signed **4 April 2026**, published in *Journal Officiel* **n°25** on **5 April 2026**, and is fully operational from **1 January 2027**.

Which of the old 58 wilayas each new one was carved out of is **not** in this dataset, and is not guessed — see [docs/DATA_PROVENANCE.md](docs/DATA_PROVENANCE.md).

### How do I look up an Algerian postal code?

```js
import { findByPostalCode } from "algeria-wilayas-communes";

findByPostalCode("19018").map((c) => c.name.fr); // → ["Ain Lahdjar"]
```

A postal code can map to more than one commune (17 codes are shared), so this always returns an array. Codes are **strings**, not integers — `"05000"` is real, and parsing it as a number loses the leading zero.

### How do I get all the communes of a wilaya?

```js
import { getCommunesOfWilaya } from "algeria-wilayas-communes";

getCommunesOfWilaya(19).length; // → communes of Setif
```

### Is there a list of Algerian communes in Arabic?

Yes — every one of the 69 wilayas, 558 daïras and 1541 communes carries `name.ar` alongside `name.fr` and `name.en`. Search works in Arabic too, including without diacritics:

```js
import { search } from "algeria-wilayas-communes";

search("سطيف")[0].item.name.ar; // → "سطيف"
```

`name.en` is a transliteration and equals `name.fr` for all but one record: Alger → **Algiers**. That is honest rather than padded — Algerian place names use the Latin alphabet, so there is only one real exonym.

### Can I use this commercially?

Yes, unconditionally. The data is **CC0 1.0** — public domain, no attribution required, no share-alike. See [LICENSE](LICENSE).

### How do I cite this dataset?

[CITATION.cff](CITATION.cff) is machine-readable; GitHub renders a "Cite this repository" button from it.
## License

Released under **[CC0 1.0](LICENSE)** — public domain. Use it in anything, no attribution required (a link back is always appreciated).

---

Maintained by **El Amin** · [el-amin.dev](https://el-amin.dev) · [@el-amin-dev](https://github.com/el-amin-dev)

---

<sub>**Keywords / mots-clés / كلمات مفتاحية** — Algeria wilayas communes daïras dataset · Algeria administrative divisions JSON · Algeria postal codes / ZIP codes · 48 / 58 / 69 wilayas (2019 & 2025 reform) · liste des wilayas et communes d'Algérie · découpage administratif Algérie · code postal Algérie · daira baladiya wilaya dz · قائمة ولايات وبلديات الجزائر · الولايات والدوائر والبلديات · الرمز البريدي الجزائري · التقسيم الإداري الجزائري · 69 ولاية · wilaya dz json · algeria cities npm pip.</sub>
