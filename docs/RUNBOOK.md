# Runbook

Common commands for maintaining this dataset. The build and release steps need
`pnpm` and `node`; everything else — validation, counts, lookups — uses `git`,
`gh`, `jq` and `python3` only.

## Regenerate derived files

After any edit to `data/algeria.json`, rebuild everything derived from it. There
is exactly one way to do that:

```bash
pnpm build:data
```

It regenerates the four flat files (`algeria.json`, `wilayas.json`,
`dairas.json`, `communes.json`) and the 69 per-wilaya files under
`data/by-wilaya/`, byte-identically to what is committed today, and it
additionally emits the generated TypeScript under `packages/js/src/generated/`
and the shared fixtures under `shared/fixtures/` — none of which any hand-run
filter updates. It also runs 26 integrity assertions (A0–A25) on the way
through.

**A rebuild that produces a diff in `data/` is a bug, not an update.** The
generator reproduces the published bytes; if it stops doing that, the generator
changed, and that change is what needs reviewing.

## Validate

```bash
# Integrity: counts, codes, cross-checks (no dependencies)
python3 shared/validate.py

# Schema (needs: pipx install check-jsonschema)
check-jsonschema --schemafile shared/schema/algeria.schema.json data/algeria.json
check-jsonschema --schemafile shared/schema/reform.schema.json data/raw/reform.json

# Confirm every JSON file parses
find data shared/schema -name '*.json' -print0 | xargs -0 -I{} sh -c 'jq empty "{}" && echo "ok: {}"'
```

## Quick counts

```bash
jq '{wilayas: .nb_wilayas, dairas: .nb_dairas, communes: .nb_communes, pc_ok: .codes_postaux_renseignes, pc_missing: .codes_postaux_manquants}' data/algeria.json

# Communes across all per-wilaya files should sum to 1541
jq -s '[.[].nb_communes] | add' data/by-wilaya/*.json
```

## Useful lookups

```bash
# All 69 wilaya names
jq -r '.wilayas[].nom_fr' data/wilayas.json

# Communes of one wilaya (e.g. Alger = 16)
jq -r '.dairas[].communes[].nom_fr' data/by-wilaya/16.json

# Find a commune by name (case-insensitive contains)
jq '.communes[] | select(.nom_fr | ascii_downcase | contains("adrar"))' data/communes.json

# Find a commune by postal code
jq '.communes[] | select(.code_postal == "16000")' data/communes.json

# List the communes with a missing postal code (48 of them)
jq -r '.communes[] | select(.code_postal == null) | "\(.wilaya_num)\t\(.nom_fr)"' data/communes.json

# Count communes per wilaya
jq -r '.wilayas[] | "\(.wilaya_num)\t\(.nom_fr)\t\(.nb_communes)"' data/wilayas.json
```

## Full rebuild + check in one go

```bash
pnpm build:data && python3 shared/validate.py && git diff --exit-code data/
```

Regenerate, validate, then prove the regeneration changed nothing in `data/`.
The third command is the one that matters: it fails loudly if the build no
longer reproduces the published bytes.

## Work on the Python package

```bash
# REQUIRED FIRST. packages/python/src/algeria_wilayas_communes/data/ is
# gitignored and only vendored in at publish time, so a fresh checkout imports
# but cannot read a byte of data. This symlinks the real dataset into place.
make dev

python3 -m venv .venv && . .venv/bin/activate
pip install -e "packages/python[dev]"

make check          # pytest + mypy --strict + ruff + ruff format --check
```

The two packages are one product: same record ids, same search scores, same
answers. What holds them together is `shared/` — the rules in
`shared/contract/*.md` and the machine-readable fixtures in
`shared/fixtures/*.json`, which BOTH test suites read.

```bash
# Regenerate the fixtures (they are build output, like data/ and generated/)
pnpm build:data
pnpm build:data --check     # fails if anything is stale or orphaned
```

**Never hand-edit `shared/fixtures/`.** Change the implementation, run
`pnpm build:data`, and review the fixture diff — that diff *is* the change to
the cross-language contract, which is exactly what wants reviewing.

## Release a new version

Two packages, one version number, one tag. Follow the sequence below; nothing
else is supported.

### 0. One-time setup: the npm trusted publisher

**Do this once, before the first tag, or the npm half of every release fails.**

`publish-npm.yml` authenticates with npm **Trusted Publishing** (OIDC) and
carries no `NPM_TOKEN`. npm has to be told to trust this repository:

> npmjs.com → the `algeria-wilayas-communes` package → **Settings** →
> **Trusted Publisher** → **GitHub Actions** → owner `el-amin-dev`, repository
> `algeria-wilayas-communes`, workflow file `publish-npm.yml`.

Until that publisher exists the publish step fails with an auth error and
nothing is published — which is the intended behaviour, not a bug.

This replaced a token that never worked: both `v1.0.0` and `v1.1.0` failed with
`npm error code EOTP` ("requires a one-time password"), which is why npm sat at
1.0.0 while PyPI reached 1.1.0. Rotating the token does not fix EOTP — it is
about the token's type and the account's 2FA policy, not its age. The full
timeline is in `docs/DECISIONS.md` ADR-017.

**Done on 1 January 2027, before the v2.0.0 release.** The settings in place:

| field | value |
|---|---|
| Publisher | GitHub Actions |
| Organization or user | `el-amin-dev` |
| Repository | `algeria-wilayas-communes` |
| Workflow filename | `publish-npm.yml` |
| Environment name | *(empty)* |
| Allow `npm publish` | **checked** |
| Allow `npm dist-tag` | checked |

Three of those rows are easy to get wrong and each breaks the publish:

- **Environment name must stay empty.** `publish-npm.yml` declares no
  `environment:`, and npm matches the OIDC claim exactly. A value here — even a
  plausible one like `release` — makes every publish fail to authenticate.
- **`Allow npm publish` must stay checked**, even though npm labels it *"Not
  recommended. For stronger security, leave this unchecked to require staged
  publishing for new versions."* The workflow runs `npm publish` directly, not
  `npm stage publish`. Unchecking it to follow npm's advice would fail every
  release until someone rewrites the workflow around staging.
- The fields are **fixed once created**. To change owner, repo or workflow
  filename you delete the connection and make a new one.

Creating the connection needs a **2FA security key touch** in the browser. It
cannot be done unattended, and no token substitutes for it.

To confirm it worked, see step 5: `dist.attestations` must be present.

### 1. Write a changeset

Changesets owns the version bump and the changelog — neither is edited by hand.

```bash
pnpm changeset       # pick the bump, write the note
```

Commit the generated file in `.changeset/` with the change it describes.

**`CITATION.cff` is not part of this and carries no version.** Changesets writes
`packages/js/package.json` and `CHANGELOG.md` and nothing else, so a `version:`
or `date-released:` in `CITATION.cff` would be stale from the next release
onward and would publish a wrong value in GitHub's "Cite this repository" panel.
Both fields are optional in CFF 1.2.0 and are deliberately absent; the file's
`message:` asks the citer to supply the version they used. Do not add either
field back without a mechanism that keeps it current — and `date-released` is a
release date, never `LAST_VERIFIED`, which is when the data was last checked.

### 2. Let the release workflow open the version PR

On every push to `main`, `.github/workflows/release.yml` runs
`changeset version` and opens (or updates) a PR titled
**"chore: version packages"**, carrying the bumped `package.json` and the
regenerated `CHANGELOG.md`.

That workflow **never publishes and never tags.** There is deliberately no
`publish:` input on `changesets/action`: `packages/python` is not a pnpm
workspace member, so changesets cannot see it and could never publish it.
Letting changesets publish npm on its own would mean a second, divergent path
for PyPI and would destroy the guarantee that a version number means the same
1541 communes on both registries. See `docs/DECISIONS.md` ADR-015.

### 3. Merge it, then push the tag by hand

Merging publishes nothing. A human pushes the tag:

```bash
git checkout main && git pull
git tag "v$(node -p "require('./packages/js/package.json').version")"
git push origin --tags
```

### 4. One tag, both registries

That single `v*` tag fans out to **both** publish workflows —
`.github/workflows/publish-npm.yml` and `.github/workflows/publish-pypi.yml`
both trigger on `push.tags: ["v*"]`. They run from the same commit, carrying the
same `data/`, so the npm and PyPI versions are locked in lockstep by
construction rather than by discipline.

npm publishes with `--provenance`, which ties the tarball to this commit and
this workflow run. A version containing a hyphen (`2.0.0-rc.1`) goes to the
`next` dist-tag; everything else goes to `latest`.

### 5. Verify the release actually landed

```bash
npm view algeria-wilayas-communes dist-tags
npm view algeria-wilayas-communes@<version> --json | jq '.dist.attestations'   # must be present
pip index versions algeria-wilayas-communes                                    # must match npm
gh release view v<version>
```

The attestation check and the npm/PyPI version match are what actually prove the
release worked. A green workflow run is not the same evidence.

**npm holds new versions in `Validating` first, and this looks exactly like a
failed publish.** After a successful upload the version appears under *Version
History* on the package page with a `Validating` badge and the note *"Automated
review hasn't finished. The version will remain unavailable until review
completes."* During that window:

- `npm view algeria-wilayas-communes version` still reports the **previous**
  version;
- `npm install` cannot fetch the new one;
- the version is **not** listed under *Staged Packages* in account settings,
  so looking there to find it is a dead end.

It clears on its own in a few minutes. **Do not re-run the workflow to "fix"
it.** A retry fails with:

```
npm error code E409
npm error 409 Conflict - Cannot publish over previously staged version "2.0.0".
```

which reads like a hard error and is not one — it means the upload already
succeeded and is mid-review. Wait and re-check `npm view`.

### 6. Write the release body

Order matters:

1. **The licence, first.** The dataset is dedicated to the public domain under
   **CC0 1.0**: no attribution required, no copyleft, no commercial restriction.
   Vendor the JSON, embed it in a proprietary product, ship it inside a mobile
   app — nothing is owed to anyone. Say it plainly at the top; it is the reason
   most people can use this at all.
2. **The CHANGELOG section** for this version, verbatim.
3. For a major, an explicit **Breaking** block — a heading that says *Breaking*,
   never a footnote — linking to `docs/MIGRATION.md`.

After a tagged release, jsDelivr can pin it:
`https://cdn.jsdelivr.net/gh/el-amin-dev/algeria-wilayas-communes@v<version>/data/wilayas.json`

### 7. What the v2.0.0 release actually cost, and why

The first release through this path took **four tagged attempts**. Nothing
reached a registry on a bad attempt, and the registries never ended up
disagreeing — but the reasons are worth keeping, because three of the four
failures were in the *gates*, not in the packages.

**Attempt 1 — both halves failed, which was the good outcome.**

- npm died in `pack:check` with `TypeError: object is not iterable`.
  `benchmarks/pack-check.mjs` destructured `npm pack --json` as an array. It
  *is* an array on npm 11.15, which is what runs locally — but
  `publish-npm.yml` installs `npm@latest` on purpose (trusted publishing needs
  ≥ 11.5.1), and that npm returns something else. The gate that protects the
  publish was the thing that failed it, and it passed every local run.
- PyPI died in the wheel check with `expected 74 data files (73 published +
  reform.json), got 75`. The strip step removed build inputs **by name**, and
  `data/raw/postal-corrections.json` — the correction ledger from ADR-018 — had
  been added long after that step was written.

Both failed *before* uploading, so npm and PyPI both stayed where they were.
That is the system working: a release that had skipped these gates would have
shipped a wheel carrying an unsanitized build input.

**Fixes.** `pack-check.mjs` now finds the first record carrying a `files[]`
array, whatever wraps it. The PyPI strip now deletes everything in `data/raw/`
**except** `reform.json` — by exclusion, which is what the wheel's own
assertion two lines later already says, so a future build input cannot break a
release by existing.

**Attempt 2 — PyPI landed, npm did not. This is the dangerous state.**

The `pack:check` fix was still wrong: newer npm returns a **map keyed by
package name**, so `.files` was `undefined`. Meanwhile PyPI published 2.0.0
successfully. For a few minutes PyPI was on 2.0.0 and npm on 1.0.0 — exactly
the lockstep breakage ADR-015 exists to prevent, and the same shape as the
v1.1.0 incident.

It was closed by fixing the parser and re-tagging immediately, not by waiting.
**If this happens again, treat it as the only thing that matters** until the
lagging registry catches up.

**Attempt 3 — the `E409` that was not a failure.** See step 5: the upload had
succeeded and was in `Validating`. Retrying produced *"Cannot publish over
previously staged version"*.

**Attempt 4 — live.** npm and PyPI both on 2.0.0, provenance attested.

#### Moving a tag

Attempts 2–4 reused `v2.0.0` rather than burning versions:

```bash
git push origin :refs/tags/v2.0.0   # delete remote
git tag -d v2.0.0 && git tag v2.0.0 # re-point at the fixed commit
git push origin v2.0.0
```

**This is only safe while nothing has published from that tag.** Once either
registry has accepted the version, the tag is a historical fact: neither npm
nor PyPI lets you replace a version, so the next attempt needs a new number.
Check `npm view <pkg> version` and the PyPI JSON API **before** deleting a tag,
and remember that npm's `Validating` state counts as published-already.

#### The lesson worth keeping

Every one of these failures was environmental drift or our own new files —
never the data, the tests or the packages. The 1 259 tests, the byte-identity
gate and the cross-language conformance suite all passed throughout. What broke
were the assumptions the release scripts made about *tools*: that `npm pack
--json` has one shape, that `data/raw/` has a fixed file list, and that a
successful upload is immediately visible. Write release tooling so that each of
those is discovered loudly rather than assumed.

### 8. What v3.0.0 cost: the same assumption, one layer deeper

One failure, and it is the *same* entry in the lesson above — "that `data/raw/`
has a fixed file list" — found again at the next level down. The sanitizer had
already been rewritten to work by exclusion rather than by naming files, and its
comment claimed that meant "a future raw input cannot break a release again". It
removed what it found with `Path.unlink()`, which raises on a directory, and
v3.0.0 added `data/raw/jo/`: the verbatim *Journal Officiel* extracts the whole
release rests on.

```
IsADirectoryError: [Errno 21] Is a directory:
  packages/python/src/algeria_wilayas_communes/data/raw/jo
```

**npm had already published when PyPI died.** That is the lockstep break ADR-015
exists to prevent, and it is the worst shape of it: the registry with the wrong
data was the one still serving users. The two workflows are independent jobs on
the same tag, so nothing stops one from landing without the other.

Three things made the recovery cheap, and all three are worth keeping:

1. **PyPI failed *before* uploading**, so `3.0.0` was not burned. PyPI never
   lets a filename be reused; had it failed mid-upload, the only way out would
   have been a new version number.
2. **The fix was provable offline.** The whole sanitizer step was replayed
   against a copy of `data/`, and the result checked against the two counts the
   wheel check asserts — 74 data files, 69 by-wilaya — before the tag moved.
   A release path you can dry-run is worth more than one you can retry.
3. **Moving the tag was still legal for PyPI.** npm 3.0.0 was immutable, but
   repointing `v3.0.0` at the fixed commit let PyPI publish the same number
   with byte-identical `data/`, which is what ADR-015 actually guarantees.

**Two traps, recorded because both cost time here.**

The registry packument lagged roughly three minutes behind a successful publish:
`npm view` reported `2.0.0`, and the HTTP API had no `3.0.0` entry at all, while
the workflow log already showed `+ algeria-wilayas-communes@3.0.0`. §5 above
describes this as `Validating`; the practical rule is that **the workflow log is
the evidence a publish happened, not the registry**. The same lag then hit PyPI
twice over — its JSON API answered `3.0.0` several minutes before `pip install`
could resolve it, because the JSON API and the simple index propagate
separately.

And `npm publish` is now idempotent: it asks the registry for the exact version
and stands down if it is already there. Without that, every tag move after a
successful npm publish leaves a red `Publish npm` run that is indistinguishable
from a real failure.

## Release the MCP server

A **different package, a different tag and a different workflow** from the
release above. `algeria-wilayas-communes-mcp` ships on `mcp-v*` and
`.github/workflows/publish-mcp.yml` is the only thing that listens for it.
Nothing here touches npm's or PyPI's `algeria-wilayas-communes`, and pushing a
`v*` tag does not publish the MCP server. `docs/DECISIONS.md` ADR-029 has the
reasoning; ADR-019 and ADR-015 have why the two tags are separate at all.

**The one thing to get right.** `packages/mcp/package.json` declares

```json
"algeria-wilayas-communes": "workspace:^"
```

`pnpm publish` rewrites that to a real range when it packs. **`npm publish`
does not** — it ships `workspace:^` verbatim, and no registry can resolve it.
npm never lets a version be replaced, so that mistake burns the version. Use
`pnpm` to pack, always, and check the tarball rather than trusting that it
worked.

### 1. Dry-run the whole thing offline, before any tag

This is the v3.0.0 rule (§8) applied on purpose: replay the release step against
a copy first. Everything below runs without publishing anything.

```bash
export TMP="${TMPDIR:-/tmp}"

pnpm install --frozen-lockfile
pnpm build                                      # the library: dist/ carries the types
pnpm -F algeria-wilayas-communes-mcp build      # the server: dist/index.mjs
pnpm -F algeria-wilayas-communes-mcp pack --pack-destination "$TMP"
```

Then read the tarball. This is the check, not a formality:

```bash
TARBALL="$TMP/algeria-wilayas-communes-mcp-$(node -p "require('./packages/mcp/package.json').version").tgz"

tar -xzOf "$TARBALL" package/package.json | grep '"algeria-wilayas-communes"'
#   "algeria-wilayas-communes": "^3.0.0"      <- correct, pnpm rewrote it
#   "algeria-wilayas-communes": "workspace:^" <- STOP. npm packed this. Do not publish.

tar -tzf "$TARBALL"
#   package/LICENSE  package/package.json  package/README.md  package/dist/index.mjs
```

Now install it the way a consumer will, **outside the repository**. Inside it,
pnpm resolves the library to the workspace link, so a broken dependency range
resolves anyway and the check passes for the wrong reason:

```bash
rm -rf "$TMP/mcp-smoke" && mkdir -p "$TMP/mcp-smoke" && cd "$TMP/mcp-smoke"
npm init -y > /dev/null
npm install --no-audit --no-fund "$TARBALL"
node -p "JSON.parse(require('node:fs').readFileSync('node_modules/algeria-wilayas-communes/package.json','utf8')).version"
```

That printed version is npm resolving the rewritten range **from the real
registry**. If it fails, the range points at a library version that is not
published — see step 2.

Then drive the installed server over stdio, the way a client does:

```bash
{
  printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"dry-run","version":"0"}}}'
  printf '%s\n' '{"jsonrpc":"2.0","method":"notifications/initialized"}'
  printf '%s\n' '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"get_algeria_wilaya","arguments":{"code":19}}}'
} | ./node_modules/.bin/algeria-wilayas-communes-mcp
```

Two JSON lines come back: an `initialize` result carrying a `protocolVersion`,
and a tool result whose text begins `Wilaya 19 — Setif`. The server exits 0 when
stdin closes. `cd` back to the repository afterwards.

`publish-mcp.yml` runs these same three checks as gates, so a dry-run that
passes here is a job that gets as far as the publish step.

### 2. Check the library version in the commit you are about to tag

The rewrite reads `packages/js/package.json` **as committed**, not anything the
tag knows. So tagging at a commit whose library version has been bumped ahead of
its own release produces a perfectly well-formed range that nothing can install:

```bash
LIB=$(node -p "require('./packages/js/package.json').version")
npm view "algeria-wilayas-communes@$LIB" version   # must print $LIB
```

Empty output means the library at that version is not on npm yet. Push the `v*`
release first, wait for the packument (§8: it lagged about three minutes), and
only then tag the MCP server.

### 3. The first version goes up by hand

**Only the first one.** npm configures a trusted publisher per package, and a
package that does not exist has no settings page to configure — so the workflow
cannot publish `0.1.0`, because it cannot authenticate for a name the registry
has never seen.

```bash
cd packages/mcp
pnpm publish --access public --no-git-checks     # NOT `npm publish`
cd ../..
```

`--no-git-checks` is required: pnpm's publish branch defaults to `master` and it
refuses to publish from anything else. `pnpm`, never `npm`, for the reason at the
top of this section.

This version carries **no provenance attestation** — provenance needs a CI OIDC
token, which a laptop does not have. Every later version gets one. The
alternative would be a publish token, which is the path ADR-017 removed.

### 4. One-time setup: the MCP trusted publisher

Once the package exists, the same ceremony as §0, naming the other workflow
file:

> npmjs.com → the `algeria-wilayas-communes-mcp` package → **Settings** →
> **Trusted Publisher** → **GitHub Actions** → owner `el-amin-dev`, repository
> `algeria-wilayas-communes`, workflow file **`publish-mcp.yml`**, environment
> name **empty**.

Every caveat in §0 applies unchanged and for the same reasons: the environment
name must stay empty because the workflow declares no `environment:`, *Allow
`npm publish`* must stay checked because the workflow does not use staged
publishing, and the fields are fixed once created. It needs a 2FA key touch in
the browser and cannot be done unattended.

### 5. Push the tag

```bash
git checkout main && git pull
git tag "mcp-v$(node -p "require('./packages/mcp/package.json').version")"
git push origin --tags
```

`mcp-v*` cannot collide with `v*`: GitHub matches a tag filter from the ref
name's first character, and `mcp-v0.1.0` has no leading `v`. Pushing it runs
`publish-mcp.yml` and nothing else.

The workflow takes the version **from the tag**, not from the committed
manifest. If the two disagree it publishes the tag's version and leaves a
`::warning::` in the log naming both — deliberate, for the reason ADR-025 gives.

Right after §3, the tag push is expected to publish **nothing**: the idempotence
guard finds the hand-published version already on the registry and exits 0. That
green run with "nothing to do" in the log is the correct outcome, not a failure.

### 6. Verify

```bash
npm view algeria-wilayas-communes-mcp dist-tags
npm view algeria-wilayas-communes-mcp@<version> --json | jq '.dist.attestations'
npx -y algeria-wilayas-communes-mcp < /dev/null          # exits 0, prints nothing
```

`attestations` is `null` for the hand-published first version and present from
then on.

**Read the workflow log, not the registry, to decide whether a publish
happened** — §8's rule, and it cost time there. A `+ algeria-wilayas-communes-mcp@<version>`
line in the log is the evidence. npm's packument lagged a successful publish by
roughly three minutes during v3.0.0, so an empty `npm view` within a few minutes
of a green run means nothing is wrong. Do not re-run the job to "fix" it.

### 7. If a tag has to move

Same rules and same danger as §7's *Moving a tag*, with one thing in its favour:
there is no second registry here, so an MCP release cannot end up half-published
the way v3.0.0 did. The guard in the publish step means a tag move after a
successful publish leaves a green run rather than a red one.

```bash
git push origin :refs/tags/mcp-v<version>
git tag -d mcp-v<version> && git tag mcp-v<version>
git push origin mcp-v<version>
```

Only safe while nothing has published from that tag. Check
`npm view algeria-wilayas-communes-mcp version` first, and remember that npm's
`Validating` state counts as published already (§5).

### What is not gated, and why it matters here

Nothing in this repository lints workflow YAML: `ci.yml` has no actionlint step
and `.prettierignore` excludes `.github/`. `publish-mcp.yml` is therefore checked
by nothing until a tag fires it. After editing it, at minimum confirm it still
parses:

```bash
python3 -c "import yaml,sys; yaml.safe_load(open('.github/workflows/publish-mcp.yml')); print('parses')"
```

A `: ` inside an unquoted step name is enough to break it, and that is not a
failure you want to discover from a tag push.

## Repo metadata (discoverability)

```bash
# Update description
gh repo edit el-amin-dev/algeria-wilayas-communes \
  --description "🇩🇿 Algeria administrative divisions — 69 wilayas, daïras & 1541 communes (2025/2026 reform). JSON with Arabic/French/English names + postal codes. For jq, JS/TS, Python, Java."

# Add / remove topics
gh repo edit el-amin-dev/algeria-wilayas-communes --add-topic algeria,wilayas,communes,dairas,postal-code,json,dataset,open-data,dz
```

## CI

`.github/workflows/ci.yml` runs seven jobs on every push and pull request:

| Job | What it proves |
|---|---|
| `validate` | Every JSON file parses (jq sweep), `data/algeria.json` and `data/raw/reform.json` match their JSON Schemas, `shared/validate.py` passes, and the correction ledger matches `shared/schema/corrections.schema.json` and is applied to the dataset (`node scripts/apply-corrections.mjs --check`). |
| `python` | The Python suite on the 3.9 – 3.14 matrix. 3.9 is the declared floor (ADR-014). |
| `cross-language` | Both packages answer identically on the `shared/fixtures/` conformance set. |
| `node` | Node 22 / 24 matrix. The full gate list, **in the order the job runs them**: `build`, build the MCP server, `typecheck`, `lint`, `format:check`, copy `data/` into the package, type tests, tests with coverage, `lint:publish`, `size`, `bench:import`, `treeshake:proof`. |
| `engines-floor` | Node 18 / 20 matrix. Builds on 22, then re-points Node at the floor and imports the **built artifact** — ESM entry, CJS entry, and the narrow subpaths. |
| `bun` | The built ESM **and** CJS entries import cleanly under Bun. |
| `data` | `data/` is byte-identical to what the generator produces, plus `pnpm build:data --check`. |

**The `node` step order is load-bearing. Do not "tidy" it.** Two steps come
before the tests on purpose:

- **`build` first.** `tests/compat/cjs.test.ts` skips its whole `require()`
  suite when `packages/js/dist/` is absent, and then asserts unconditionally
  that `dist/` existed. Run the tests on a fresh checkout with no build and that
  assertion fails, reporting a missing build as a test failure. The CJS contract
  is the thing that went a whole release untested, so the suite is deliberately
  loud about being unable to check it.
- **The `data/` copy second.** `packages/js/data/` is gitignored — it exists only
  because `publish-npm.yml` copies `data/` in before packing. Two later steps
  need it: the CJS test proves `exports["./data/*"]` still resolves, and
  `lint:publish` runs publint, which packs the package and reports
  `pkg.exports["./data/*"] … does not match any files` when it is missing. It is
  a **copy**, the same two lines as `publish-npm.yml`, not the symlink `make dev`
  creates — `pnpm pack` does not follow a symlinked directory, so a link would
  satisfy the resolver and still produce a tarball with no data in it.

**Why the `node` matrix is 22 / 24 and not 18 / 20 / 22.** Those are the versions
the **dev toolchain** runs on, which is a different question from the runtime
floor promised to consumers: pnpm 11.21 (pinned by `packageManager`) needs
`>=22.13`, and size-limit 13 needs `^22.18 || ^24 || >=26`. A Node 18 leg dies in
`Set up Node` before a single gate executes. `engines.node` is still `">=18"`,
and `engines-floor` is what tests that promise — on the artifact a consumer
actually runs, without the toolchain a consumer never installs.

There is also a monthly `freshness` workflow. It **opens an issue** rather than
failing a pull request — a dataset going stale is a maintenance prompt, not a
reason to block someone's fix. It fires when `LAST_VERIFIED` is more than 274
days (9 months) old.

```bash
gh run list --limit 5          # recent CI runs
gh run watch                   # live-follow the latest run
gh run view --log-failed       # logs of the failing step
```
