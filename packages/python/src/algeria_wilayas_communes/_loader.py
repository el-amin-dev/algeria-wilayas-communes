"""Reading the bundled dataset.

Decision **PY-D2**: the data stays as the same ``data/*.json`` files the jq and
CDN consumers read, loaded lazily. It is deliberately NOT inlined into generated
``.py`` literals the way the JavaScript package inlines its data as TypeScript
constants.

That inlining exists for one reason: ``node:fs`` breaks browsers, bundlers,
Cloudflare Workers, Deno and React Native, so a JS package that reads files
cannot run in any of them. **Python has no equivalent constraint** — no bundle
size, no browser target, no tree-shaking. A 1541-record ``.py`` literal would be
slow to byte-compile on first import and heavy in memory for zero benefit.

Nothing here runs at import time. The first call to a public accessor is what
reads a file, and only the file it needs: a caller who only wants
:func:`~._api.get_wilayas` never parses the 592 KB ``communes.json``.

── Why ``importlib.resources`` is no longer imported at module scope ────────

It was, and `benchmarks/python/` is what found the cost. ``from
importlib.resources import files`` pulls in ``importlib.resources._common``,
which imports ``tempfile`` for :func:`~importlib.resources.as_file`, which
imports ``shutil``, which on 3.14 imports the compression modules —
``compression.zstd`` included, to resolve one directory path.

``python -X importtime`` attributed 9.9 ms to that chain, but instrumentation
inflates per-module costs, so the number that matters is the one the harness
measured without it: the import column went from **33.6 ms to 26.5 ms**, a
7.1 ms saving and a fifth of what importing this package cost. Every first call
got ~3 ms cheaper too, which was not the aim but follows from the same change —
``files()`` resolved the package spec on first use rather than at import, so
that work was sitting in the first-call column as well.

So the filesystem case is now handled with ``os.path`` and :func:`open`, which
cost nothing because the interpreter has already imported ``os`` before any
user code runs, and ``importlib.resources`` is imported **inside**
:func:`_load_via_resources` — reached only when the package is not a real
directory on disk. That is the zipimport / ``pex`` / frozen-executable case the
``Traversable`` API exists for, which is why the fallback is kept rather than
deleted: a wheel installed normally is a directory, but the API must not start
failing for people who ship the package inside a zip. They pay the 9.9 ms; for
everybody else it is gone. See ADR-027.
"""

from __future__ import annotations

import json
import os
from functools import cache
from typing import Any

__all__ = ["load"]

_PACKAGE = "algeria_wilayas_communes"

#: Resolved once, at import, from ``__file__`` alone — no I/O, no ``stat``, no
#: ``importlib.resources``. ``__file__`` is absolute for imported modules on
#: every version this package supports (3.9+), but ``abspath`` is kept because
#: it is free and the failure it prevents is silent.
#:
#: Read through ``globals().get`` rather than directly: a namespace package or an
#: exotic frozen loader can omit ``__file__`` entirely, and ``abspath(None)``
#: would then raise a ``TypeError`` *at import* — before the fallback that exists
#: precisely for those loaders could run. Empty means "no fast path", and
#: :func:`load` goes straight to :func:`_load_via_resources`.
_MODULE_FILE = globals().get("__file__")
_DATA_DIR = (
    os.path.join(os.path.dirname(os.path.abspath(_MODULE_FILE)), "data") if _MODULE_FILE else ""
)

#: How to fix the one failure every contributor hits on a fresh checkout.
_MISSING_DATA_HINT = (
    "If you are running from a git checkout, the dataset is not vendored into "
    "the package tree - it is gitignored and only copied in at publish time. "
    "Run `make dev` from the repo root (or "
    "`ln -sfn ../../../../data packages/python/src/algeria_wilayas_communes/data`) "
    "and try again."
)


def _load_via_resources(filename: str) -> Any:
    """Read one data file through ``importlib.resources``.

    The slow path, for a package that is not a directory on a real filesystem:
    zipimport, ``pex``, a frozen executable. ``importlib.resources`` is imported
    here rather than at module scope because it costs 7.1 ms of import time that
    no ordinary wheel install has any use for.

    It is also the path that raises the not-found error for everyone, because
    the fast path cannot tell "this file is missing" from "this package is not a
    directory" — both arrive as an :class:`OSError` — and guessing wrong would
    mean reporting "no dataset" to someone whose dataset is simply in a zip.
    """
    from importlib.resources import files

    target = files(_PACKAGE) / "data"
    # Split rather than passing "by-wilaya/19.json" through as one segment:
    # Traversable joins one path component at a time, and a bare "/" inside a
    # name is not guaranteed to work outside a plain filesystem loader.
    for part in filename.split("/"):
        target = target / part
    try:
        with target.open("r", encoding="utf-8") as handle:
            parsed: Any = json.load(handle)
            return parsed
    except (FileNotFoundError, NotADirectoryError) as exc:
        raise FileNotFoundError(
            f"{filename} not found in the package data directory. {_MISSING_DATA_HINT}"
        ) from exc


@cache
def load(filename: str) -> Any:
    """Parse one bundled JSON file, once per process.

    Args:
        filename: A path relative to the package's ``data`` directory, using
            ``/`` as the separator, e.g. ``"communes.json"`` or
            ``"by-wilaya/19.json"``.

    Returns:
        The parsed JSON. Typed ``Any`` on purpose: this is the boundary where
        untyped data enters the package, and it is the only place ``Any`` is
        allowed. Everything above this line is projected into frozen dataclasses
        and typed properly.

    Raises:
        FileNotFoundError: If the dataset is not present. The message explains
            how to fix it rather than leaving a bare stack trace - without this,
            a fresh checkout fails on the first call with no indication that a
            one-line symlink is all that is missing.
    """
    if not _DATA_DIR:
        # No `__file__`: there is no filesystem path to try. See `_MODULE_FILE`.
        return _load_via_resources(filename)

    path = os.path.join(_DATA_DIR, *filename.split("/"))
    try:
        with open(path, encoding="utf-8") as handle:
            parsed: Any = json.load(handle)
            return parsed
    except (FileNotFoundError, NotADirectoryError):
        # FileNotFoundError: no data directory, or no such file in it.
        # NotADirectoryError: `_DATA_DIR`'s parent is a file, which is what a
        # zipimported package looks like from os.path's point of view.
        #
        # Deliberately NOT a bare `except OSError`: a PermissionError or an
        # EISDIR means the file is there and something is wrong with it, and
        # retrying through another API would turn a precise diagnosis into
        # "dataset not found". Those propagate unchanged.
        return _load_via_resources(filename)
