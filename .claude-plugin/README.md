# `algeria-wilayas-communes` — Claude Code plugin

Makes Claude Code answer questions about Algeria's administrative divisions by **looking them
up** rather than recalling them.

The reason the plugin exists is narrow and specific. Asked how many wilayas Algeria has, a model
answers **58** with confidence: that was true from 2019 until April 2026, and it is still what
nearly every page on the open web says. Loi 26-06 took the count to **69**. A lookup is right;
recall is wrong.

## What it installs

One skill, `algeria-administrative-divisions`, which triggers on wilaya / daïra / commune and
postal-code questions in English, French and Arabic, and which drives the published
`algeria-wilayas-communes` CLI through `skills/algeria-administrative-divisions/scripts/dz.sh`.

No commands, no agents, no hooks.

## Install

From this repository, used as its own marketplace — one step on Claude Code 2.1.275 or later:

```
/plugin install algeria-wilayas-communes --marketplace el-amin-dev/algeria-wilayas-communes
```

On an earlier version, add the marketplace first:

```
/plugin marketplace add el-amin-dev/algeria-wilayas-communes
/plugin install algeria-wilayas-communes@algeria-wilayas-communes
```

Or, against a local checkout:

```
claude --plugin-dir /path/to/algeria-wilayas-communes
```

Requires **Node.js 18+** on `PATH`. The first lookup fetches `algeria-wilayas-communes@3` from
npm — a 1.9 MB download, about 13 MB unpacked — and is cached by npx from then on. Set
`AWC_BIN` to point `dz.sh` at a local v3+ build instead — useful offline, and while developing
this repository:

```
AWC_BIN="node $PWD/packages/js/dist/cli.mjs" ./skills/algeria-administrative-divisions/scripts/dz.sh version
```

## Why there is no `.mcp.json`

This repository also contains an MCP server, `packages/mcp`, exposing six tools over stdio. The
plugin **deliberately does not bundle it**, and ships no `.mcp.json`.

`algeria-wilayas-communes-mcp` is **not published to npm yet**. A manifest of the form

```jsonc
{ "mcpServers": { "algeria": { "command": "npx",
  "args": ["-y", "algeria-wilayas-communes-mcp"] } } }
```

would therefore fail for every user who installed the plugin today: enabling it would attempt an
install that returns **npm 404 — the requested resource could not be found**, the server would
show as failed in `/mcp`, and all six tools would be absent. The skill would still work, so the
only effect of shipping that manifest now is a broken server entry and a confusing error.

Pointing the manifest at `${CLAUDE_PLUGIN_ROOT}/packages/mcp/dist/index.mjs` does not help
either: `dist/` is a build artifact that is not committed, so it is absent from a fresh clone or
plugin install until someone runs `pnpm build` in the repository.

The published `algeria-wilayas-communes@3.0.0` CLI, which the skill uses, already covers the
same ground — search, wilaya, commune, postal-code and reform lookups — with no unpublished
dependency and no server process.

### Adding the server once it is published

After `algeria-wilayas-communes-mcp` is on npm, create `.mcp.json` at the plugin root with the
version pinned:

```json
{
  "mcpServers": {
    "algeria-wilayas-communes": {
      "command": "npx",
      "args": ["-y", "algeria-wilayas-communes-mcp@0.1.0"]
    }
  }
}
```

The skill needs no change: it prefers structured tools when they are present and falls back to
the CLI when they are not. Verify with `npm view algeria-wilayas-communes-mcp version` before
committing that file — a 404 there means the manifest will fail for users.

## What the plugin will not do

The 58 → 69 parent mapping — which of the old wilayas each new one was carved out of — is
**unsourced and ships unfilled**. `resolveLegacyWilaya`, `resolveCurrentWilaya` and
`asOf: "58"` raise `ReformMappingUnavailableError` rather than guessing, and the skill instructs
against inferring the mapping from postal prefixes, name similarity, geography or prior
knowledge. A skill that invited a model to fill that gap from memory would be worse than no
skill at all.

## Licence

CC0-1.0, like the dataset.
