"""pydantic must never be on the package's import path.

These two tests are the reason the rest of ``pydantic.py`` is allowed to exist,
and they are kept **out** of ``test_pydantic.py`` on purpose: that module starts
with ``pytest.importorskip("pydantic")``, so everything in it is skipped exactly
when these checks matter most.

Both run in a subprocess. They have to: by the time pytest has imported
``test_pydantic.py`` (or run the doctests in ``pydantic.py``), pydantic is in
*this* interpreter's ``sys.modules``, and an in-process assertion would be
measuring the test suite rather than the package.
"""

from __future__ import annotations

import subprocess
import sys
import textwrap

#: Ordinary use of the package: every accessor, the search, the lazy constants.
#: If any of them reached `algeria_wilayas_communes.pydantic`, pydantic would be
#: imported and `pip install algeria-wilayas-communes` would have acquired a
#: runtime dependency it promises not to have.
_ORDINARY_USE = """
import sys

import algeria_wilayas_communes as awc

awc.get_wilayas()
awc.get_dairas()
awc.get_communes()
awc.get_wilaya(19)
awc.get_daira("19-ain-azel")
awc.get_commune("19-ain-azel-ain-lahdjar")
awc.get_dairas_of_wilaya(19)
awc.get_communes_of_wilaya(19)
awc.get_wilaya_tree(19)
awc.find_by_postal_code("19018")
awc.find_communes_by_name("Sidi Ameur")
awc.search("setif")
awc.is_wilaya_code(19)
awc.REFORM
awc.COMMUNES_MISSING_POSTAL_CODE

leaked = sorted(name for name in sys.modules if name.split(".")[0] == "pydantic")
assert leaked == [], leaked
assert "algeria_wilayas_communes.pydantic" not in sys.modules
print("CLEAN")
"""

#: The package installs and runs without pydantic; only the opt-in subpath fails,
#: and it fails with the message a user can act on.
_WITHOUT_PYDANTIC = '''
import importlib.abc
import sys


class _Blocker(importlib.abc.MetaPathFinder):
    """Pretend pydantic is not installed, whatever the venv actually has."""

    def find_spec(self, fullname, path=None, target=None):
        if fullname == "pydantic" or fullname.startswith(("pydantic.", "pydantic_core")):
            raise ModuleNotFoundError(f"No module named {fullname!r}", name=fullname)
        return None


sys.meta_path.insert(0, _Blocker())

import algeria_wilayas_communes as awc

assert awc.get_commune("19-ain-azel-ain-lahdjar").postal_code == "19018"
assert len(awc.get_communes()) == 1541

try:
    import algeria_wilayas_communes.pydantic  # noqa: F401
except ModuleNotFoundError as error:
    assert error.name == "pydantic", error.name
    print("RAISED", error)
else:
    raise SystemExit("importing the subpath without pydantic should have failed")
'''


def _run(script: str) -> str:
    result = subprocess.run(
        [sys.executable, "-c", textwrap.dedent(script)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    return result.stdout


def test_ordinary_use_never_imports_pydantic() -> None:
    assert "CLEAN" in _run(_ORDINARY_USE)


def test_the_package_works_with_pydantic_unavailable() -> None:
    output = _run(_WITHOUT_PYDANTIC)
    # The failure a user sees is the plain, searchable one - not a shimmed
    # "validation is unavailable" stub that leaves them guessing what to install.
    assert "No module named 'pydantic'" in output
