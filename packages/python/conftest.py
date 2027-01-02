"""Keep the suite collectable when the optional ``pydantic`` extra is absent.

``addopts = "-q --doctest-modules"`` over ``testpaths = ["tests", "src"]`` means
pytest **imports every module under src** to look for docstring examples -
including ``algeria_wilayas_communes/pydantic.py``, which imports pydantic at its
own top level on purpose (that is the whole design: the package must never reach
it, and a caller who asks for it without pydantic installed must get a plain
``ModuleNotFoundError``). Without this hook, a checkout without the extra fails
at *collection*, before a single test runs, which looks like a broken suite
rather than a missing optional dependency.

``pytest.importorskip`` in ``tests/test_pydantic.py`` cannot cover this: it skips
a **test module**, and the problem is a **doctest target** being imported.

This file deliberately holds nothing else. Fixtures live in ``tests/conftest.py``
where the tests that use them are.
"""

from __future__ import annotations

from importlib.util import find_spec

#: Paths are relative to this file's directory.
collect_ignore: list[str] = []

# find_spec returns None rather than raising for a module that is not installed,
# and - unlike a try/except ImportError around `import pydantic` - it does not
# put pydantic in sys.modules, which tests/test_pydantic_isolation.py checks.
if find_spec("pydantic") is None:  # pragma: no cover - exercised by CI without the extra
    collect_ignore.append("src/algeria_wilayas_communes/pydantic.py")
