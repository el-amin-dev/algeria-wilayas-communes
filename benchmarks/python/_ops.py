"""The operation set both Python children measure, and what each must return.

Kept in one file so the cold child, the warm child and the orchestrator cannot
drift: a benchmark where the warm column times a different call than the cold
column is worse than no benchmark, because the table still renders.

The set mirrors ``benchmarks/child-cold.mjs`` as closely as the two APIs allow.
Three names are shared outright (``get_wilayas``, ``get_communes``,
``find_by_postal_code``); ``get_wilaya_tree`` is the documented counterpart of
JavaScript's ``byWilaya``; ``get_dairas`` has no JavaScript root export to
compare against, but it shares ``algeria.json`` with ``get_communes`` and
leaving it out would hide which of the two pays for that parse.

The deprecated v1 shims (``get_all``, ``find_commune``, ``by_wilaya``) are
deliberately NOT measured. ``filterwarnings = ["error::DeprecationWarning"]``
makes any internal use of them a test failure, and a benchmark that is the one
place in the repo allowed to call them would be a standing invitation to
"optimize" a path no new code should take.

``none`` is the control. It imports the package and calls nothing, so its
first-call cell measures only the clock overhead. Every real row has to beat it
by orders of magnitude or the harness is timing nothing - see
``CONTROL_CEILING_MS`` in ``run.py``.

This module imports **nothing** at run time, ``typing`` least of all. It is
imported by ``child_cold.py`` before the timed region, and ``typing`` is 8.5 ms
of the package's own import cost: pre-warming it here would silently move that
8.5 ms out of the measurement. ``from __future__ import annotations`` makes the
annotations below strings, so the names never have to exist at run time - and
``child_cold.py`` asserts that they did not.
"""

from __future__ import annotations

# Not `from typing import TYPE_CHECKING`, which would import the very module
# this file exists to keep out of the preamble. A module-level `TYPE_CHECKING =
# False` is the stdlib's own workaround for the same problem (see
# `importlib.metadata`); type checkers and ruff both special-case the name.
TYPE_CHECKING = False

if TYPE_CHECKING:
    from typing import Any, Callable

#: ADR-006's canonical row throughout, exactly as the JS harness uses it:
#: wilaya 19 Setif, postal code 19018, commune id 19-ain-azel-ain-lahdjar.
POSTAL = "19018"
COMMUNE_ID = "19-ain-azel-ain-lahdjar"
WILAYA = 19

#: `find_communes_by_name` is an exact match on the normalized key, not a
#: substring search, so the JS harness's "ain" would score a legitimate 0 here
#: and make the row's result check vacuous. "Sidi Ameur" is the docstring's own
#: example of the collision the tuple return type exists for: wilayas 32 and 68.
NAME_QUERY = "Sidi Ameur"
SEARCH_QUERY = "setif"

OPS: dict[str, Callable[[Any], int | None]] = {
    "none": lambda m: None,
    "get_wilayas": lambda m: len(m.get_wilayas()),
    "get_dairas": lambda m: len(m.get_dairas()),
    "get_communes": lambda m: len(m.get_communes()),
    "get_commune": lambda m: 0 if m.get_commune(COMMUNE_ID) is None else 1,
    "find_by_postal_code": lambda m: len(m.find_by_postal_code(POSTAL)),
    "find_communes_by_name": lambda m: len(m.find_communes_by_name(NAME_QUERY)),
    "get_wilaya_tree": lambda m: len(m.get_wilaya_tree(WILAYA).dairas),
    "search": lambda m: len(m.search(SEARCH_QUERY)),
}

#: The answer each op must produce, so a timing can never be reported for a call
#: that silently returned nothing. The three bulk counts are the package's own
#: published constants, which makes this a second, independent check that the
#: shipped data still matches the shipped constants: when those disagreed - 566
#: daires against 558, before v3 - nothing in the benchmark path noticed. Now
#: the benchmark refuses to print a table.
EXPECTED: dict[str, int | None] = {
    "none": None,
    "get_wilayas": 69,
    "get_dairas": 558,
    "get_communes": 1541,
    "get_commune": 1,
    "find_by_postal_code": 1,
    "find_communes_by_name": 2,
    "get_wilaya_tree": 20,
    "search": 3,
}

#: Op order for every table and for results.json. `none` first: the control
#: belongs at the top of the table, where a reader meets it before the rows it
#: validates, not in a footnote.
ORDER = list(OPS)
