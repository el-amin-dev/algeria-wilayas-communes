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

**Why the shared fixtures live here too.** They used to sit in
``tests/conftest.py``, beside the tests that use them. Two conftest.py files in
one package are fine until pytest is invoked from the REPOSITORY ROOT -- which
is how CI runs it, ``python -m pytest packages/python -q`` -- because under the
default "prepend" import mode pytest imports both as the top-level module
``conftest`` and aborts on the basename collision:

    import file mismatch: imported module 'conftest' has this __file__ ...

Run by hand from inside this directory it never fires, so the suite passed
locally and every Python job failed on the first push. ``--import-mode=importlib``
resolves the collision but breaks ``from conftest import load_fixture`` in three
test modules, so the fix is to have one conftest rather than two. The
``collect_ignore`` guard below cannot move down into ``tests/``: it has to sit
above ``src/`` to cover the doctest targets there.
"""

from __future__ import annotations

import json
from importlib.util import find_spec
from pathlib import Path
from typing import Any

import pytest

#: Paths are relative to this file's directory.
collect_ignore: list[str] = []

# find_spec returns None rather than raising for a module that is not installed,
# and - unlike a try/except ImportError around `import pydantic` - it does not
# put pydantic in sys.modules, which tests/test_pydantic_isolation.py checks.
if find_spec("pydantic") is None:  # pragma: no cover - exercised by CI without the extra
    collect_ignore.append("src/algeria_wilayas_communes/pydantic.py")


#: conftest.py -> python -> packages -> repo root. One fewer hop than when
#: this lived in tests/, which is the only thing the move changed.
REPO_ROOT = Path(__file__).resolve().parents[2]
FIXTURES_DIR = REPO_ROOT / "shared" / "fixtures"
DATA_DIR = REPO_ROOT / "data"


def _read_json(path: Path) -> Any:
    with path.open("r", encoding="utf-8") as handle:
        return json.load(handle)


def load_fixture(name: str) -> Any:
    """One ``shared/fixtures/<name>.json``, parsed."""
    return _read_json(FIXTURES_DIR / f"{name}.json")


@pytest.fixture(scope="session")
def ground_truth() -> dict[str, Any]:
    """The measured dataset facts both packages assert."""
    return load_fixture("ground-truth")


@pytest.fixture(scope="session")
def slug_fixture() -> dict[str, Any]:
    """Input/expected pairs pinning the slug rule's edges."""
    return load_fixture("slug")


@pytest.fixture(scope="session")
def raw_dairas() -> Any:
    """``data/dairas.json`` as it sits on disk.

    Read directly rather than through the package: these tests are about the
    published file's frozen shape, and going through the projection layer would
    assert what the loader chose to keep rather than what actually ships.
    """
    return _read_json(DATA_DIR / "dairas.json")


@pytest.fixture(scope="session")
def raw_communes() -> Any:
    """``data/communes.json`` as it sits on disk."""
    return _read_json(DATA_DIR / "communes.json")
