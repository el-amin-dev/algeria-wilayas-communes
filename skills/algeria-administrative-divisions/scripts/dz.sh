#!/usr/bin/env bash
#
# Thin wrapper over the published `algeria-wilayas-communes` CLI.
#
# Why a wrapper rather than a bare `npx` in SKILL.md:
#
# 1. The major version is pinned in exactly one place. That matters more here
#    than for most packages -- v1 and v2 of this dataset answer "58 wilayas",
#    which is the wrong answer this skill exists to prevent. A globally
#    installed older binary on PATH is therefore NOT preferred over the pinned
#    fetch; it is ignored.
#
# 2. It disambiguates the CLI's exit code 1 ("the dataset has no such record")
#    from npm's exit code 1 ("the package could not be fetched"). Both are 1,
#    and conflating them is dangerous: a caller told that 1 means "not found"
#    would turn a network outage into the confident, fabricated answer
#    "Setif is not in the dataset". A fetch failure exits 69 instead.
#
# Override only with a v3+ build, for offline or development use:
#   AWC_BIN="node /path/to/repo/packages/js/dist/cli.mjs" dz.sh wilaya 19
#
# Exit codes:
#   0    found
#   1    not found -- the lookup RAN and the dataset has no such record
#   2    usage error
#   69   the lookup DID NOT RUN (package could not be fetched, no network)
#   127  npx is not installed

set -uo pipefail

PKG="algeria-wilayas-communes@3"

if [ "$#" -eq 0 ]; then
  set -- --help
fi

if [ -n "${AWC_BIN:-}" ]; then
  # Word-split on purpose: AWC_BIN may be "node /path/to/cli.mjs".
  # No fetch is involved, so exit code 1 is unambiguous here.
  # shellcheck disable=SC2086
  exec ${AWC_BIN} "$@"
fi

if ! command -v npx >/dev/null 2>&1; then
  echo "dz.sh: npx not found. Install Node.js 18+, or set AWC_BIN to a v3+ build." >&2
  exit 127
fi

# mktemp's status is checked. Unchecked, a failure leaves `err` empty, the
# redirection `2>""` then fails so npx NEVER RUNS, `$?` is 1, and 1 is the code
# this script defines as "the dataset has no such record". A missing TMPDIR --
# containers, hardened sandboxes, a full or read-only /tmp -- would have turned
# every lookup into a confident "not in the dataset".
err="$(mktemp "${TMPDIR:-/tmp}/dz-stderr.XXXXXX")" || {
  echo "dz.sh: could not create a temp file under ${TMPDIR:-/tmp}." >&2
  echo "dz.sh: the lookup DID NOT RUN. This is NOT a 'not found' result." >&2
  exit 69
}
out="$(mktemp "${TMPDIR:-/tmp}/dz-stdout.XXXXXX")" || {
  rm -f "$err"
  echo "dz.sh: could not create a temp file under ${TMPDIR:-/tmp}." >&2
  echo "dz.sh: the lookup DID NOT RUN. This is NOT a 'not found' result." >&2
  exit 69
}
# $err and $out are expanded when the trap FIRES, not when it is set, so single
# quotes are correct and a TMPDIR containing a quote cannot break the trap.
trap 'rm -f "$err" "$out"' EXIT

npx -y "$PKG" "$@" >"$out" 2>"$err"
status=$?

cat "$out"
cat "$err" >&2

# POSITIVE evidence of a genuine miss, not the absence of evidence of failure.
#
# The earlier form asked whether stderr matched `^npm (error|ERR!)` and treated
# anything else with status 1 as a real miss. That is negative evidence, and it
# broke for a one-line opt-in: with `color=always` in any .npmrc, npm's prefix
# is "\033[1mnpm\033[22m \033[31merror\033[39m ..." and `^npm ` no longer
# matches, so a network outage became "Setif is not in the dataset". The same
# hole swallowed a corrupted npx cache, a Node stack trace out of the CLI, and
# any future change to npm's log prefix.
#
# So: status 1 means a miss ONLY when the CLI actually said so on stdout.
# Everything else that exits 1 is a lookup that did not produce an answer, and
# the honest report for it is 69 -- "I could not look this up" -- which is the
# one thing a model must not confuse with "it does not exist".
if [ "$status" -eq 1 ] && ! grep -qiF 'no match' "$out"; then
  echo "dz.sh: the lookup DID NOT RUN, or produced no answer -- exit 1 without" >&2
  echo "dz.sh: the CLI's own 'no match' line (see any error above)." >&2
  echo "dz.sh: this is NOT a 'not found' result. Do not report the place as absent" >&2
  echo "dz.sh: from the dataset. Retry, or set AWC_BIN to a local v3+ build." >&2
  exit 69
fi

exit "$status"
