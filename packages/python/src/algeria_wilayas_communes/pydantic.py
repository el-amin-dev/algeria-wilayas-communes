"""``algeria_wilayas_communes.pydantic`` - optional `pydantic
<https://docs.pydantic.dev>`_ models for validating Algerian administrative data
at a trust boundary: a checkout form, a request body, a CSV import.

The Python counterpart of ``packages/js/src/zod.ts``. Same six concepts, same
reasons, shaped as pydantic rather than as Zod - see *The mapping* below.

── pydantic is an OPTIONAL EXTRA, never a dependency ───────────────────────

``pyproject.toml`` has no ``dependencies`` key at all, and the bounded
Levenshtein in ``_search.py`` is hand-rolled specifically so that
``pip install algeria-wilayas-communes`` pulls in nothing. That promise is the
reason this module is a leaf:

* it imports pydantic at its **own** top level, so importing it without pydantic
  installed fails immediately with ``ModuleNotFoundError: No module named
  'pydantic'`` - the correct, debuggable failure;
* **nothing on the package's normal import path may import this module.** Not
  ``__init__.py``, not ``_api.py``, not a lazy ``__getattr__`` branch. If the
  root entry reached it, ``import algeria_wilayas_communes`` would fail for
  every user who never asked for validation.

``tests/test_pydantic.py`` asserts the negative directly: after importing the
package and calling the accessors, ``"pydantic" not in sys.modules``.

Install it with ``pip install "algeria-wilayas-communes[pydantic]"``, or just
``pip install pydantic`` - the extra exists to name a tested version range, not
because the package needs wiring.

── The mapping ─────────────────────────────────────────────────────────────

Zod has one kind of thing (a schema object with ``.parse``); pydantic has two (a
``BaseModel`` subclass, and an annotated type a ``TypeAdapter`` validates). The
mirror follows pydantic:

=========================  ======================================  ============
``zod.ts``                 here                                    validate with
=========================  ======================================  ============
``wilayaCodeSchema``       :data:`WilayaCode`                      ``TypeAdapter``
``postalCodeSchema``       :data:`PostalCode`                      ``TypeAdapter``
``communeSchema``          :class:`CommuneModel`                   ``.model_validate``
``dairaSchema``            :class:`DairaModel`                     ``.model_validate``
``wilayaSchema``           :class:`WilayaModel`                    ``.model_validate``
``addressSchema``          :class:`AddressModel`                   ``.model_validate``
=========================  ======================================  ============

The two scalars are ``Annotated`` aliases rather than ``TypeAdapter`` instances
because that is the form that composes: they are the field types the four models
are built from, and a caller can drop them into their own model too. The
``Model`` suffix on the record models is not decoration - it keeps
``CommuneModel`` (what arrives at the boundary) distinguishable from
:class:`~algeria_wilayas_communes.Commune` (the frozen dataclass the accessors
return) in a file that imports both, which is the normal case.

── Written against pydantic v2 ─────────────────────────────────────────────

v1 is not supported and will not be: its ``@validator`` / ``parse_obj`` API is
deprecated in v2, and this package runs its own suite under
``filterwarnings = ["error::DeprecationWarning"]``, so a v1-style call here would
be a test failure rather than a warning. Everything below is v2: ``Annotated``
metadata, ``ConfigDict``, ``model_validator(mode="after")``.

── Strict where Zod is strict ──────────────────────────────────────────────

Pydantic's default "lax" mode coerces ``"19"`` to ``19``; ``z.literal(19)`` does
not. **Every field here is therefore ``strict=True``**, which is what makes the
v1 -> v2 migration trap (passing ``code_text`` where a ``code`` belongs) fail at
the boundary in both languages rather than in only one. Strict mode also rejects
``19.0`` and - like :func:`~algeria_wilayas_communes.is_wilaya_code` - ``True``,
which matters in a language where ``bool`` is a subclass of ``int``.

── The two scalars, by example ─────────────────────────────────────────────

These examples live in the module docstring rather than beside each alias
because ``pytest --doctest-modules`` executes docstrings and **not** ``#:``
comments - an example attached to an assignment would never run, and an example
that never runs is an example that rots.

A wilaya code is one of the 69 **numbers**, never the zero-padded string:

    >>> from pydantic import TypeAdapter
    >>> codes = TypeAdapter(WilayaCode)
    >>> codes.validate_python(19)
    19
    >>> codes.validate_python(6)
    6
    >>> for bad in (70, 0, "19", True, 19.0):
    ...     try:
    ...         codes.validate_python(bad)
    ...     except ValueError:
    ...         print(repr(bad), "rejected")
    70 rejected
    0 rejected
    '19' rejected
    True rejected
    19.0 rejected

A postal code is exactly five ASCII digits, as a string:

    >>> postal = TypeAdapter(PostalCode)
    >>> postal.validate_python("19018")
    '19018'
    >>> postal.validate_python("06000")
    '06000'
    >>> for bad in ("1901", "190180", "1e5", "19 018", "19018\\n", "١٦٠٠٠", 19018):
    ...     try:
    ...         postal.validate_python(bad)
    ...     except ValueError:
    ...         print(repr(bad), "rejected")
    '1901' rejected
    '190180' rejected
    '1e5' rejected
    '19 018' rejected
    '19018\\n' rejected
    '١٦٠٠٠' rejected
    19018 rejected
"""

from __future__ import annotations

from typing import Annotated, Optional

from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator
from pydantic_core import InitErrorDetails, PydanticCustomError

from ._guards import MAX_WILAYA_CODE, MIN_WILAYA_CODE

__all__ = [
    "AddressModel",
    "CommuneModel",
    "DairaModel",
    "PostalCode",
    "WilayaCode",
    "WilayaModel",
]


#: A wilaya code: one of the 69 **numbers** 1..69.
#:
#: Numbers, not the zero-padded strings ``"01".."69"`` (ADR-003). ``"19"`` is
#: ``Wilaya.code_text``, a derived display form, and passing it here is
#: rejected. That rejection is the point: it is the v1 -> v2 migration trap,
#: caught at the boundary instead of surfacing as a ``None`` lookup three layers
#: in.
#:
#: The bounds come from ``_guards``, the same two constants
#: :func:`~algeria_wilayas_communes.is_wilaya_code` decides membership with, so
#: there is one place in the package that knows how many wilayas there are. A
#: contiguous ``ge``/``le`` rather than Zod's 69-literal union, which also means
#: ``model_json_schema()`` emits a readable ``minimum``/``maximum`` pair instead
#: of a 69-entry ``enum``. Validating 1..69 arithmetically reads no data file,
#: which is what lets a boundary guard stay a boundary guard.
#:
#: Worked examples are in the module docstring, where pytest runs them.
WilayaCode = Annotated[int, Field(strict=True, ge=MIN_WILAYA_CODE, le=MAX_WILAYA_CODE)]

#: A well-formed Algerian postal code: exactly five digits, as a string.
#:
#: Note the three things it deliberately does **not** do:
#:
#: * **It does not check the code exists in the dataset.** Shape and membership
#:   are different questions; use
#:   :func:`~algeria_wilayas_communes.find_by_postal_code` for the second.
#: * **It does not accept ``None``.** Nullability is applied at the record level
#:   (:class:`CommuneModel`), because that is where the 48 holes live - a *form*
#:   asking a person for their postal code should require one.
#: * **It does not accept non-ASCII digits.** The class is ``[0-9]``, never
#:   ``\\d``: ``\\d`` is Unicode-aware in both Python's ``re`` and pydantic's
#:   regex engine, so Eastern Arabic numerals would otherwise pass - in a
#:   library whose dataset is half Arabic. ``_guards`` spells it out the same
#:   way, for the same reason.
#:
#: Worked examples are in the module docstring, where pytest runs them.
PostalCode = Annotated[str, Field(strict=True, pattern=r"^[0-9]{5}$")]


class _NameModel(BaseModel):
    """The trilingual name object every record carries.

    Internal on purpose, exactly as ``nameSchema`` is in ``zod.ts``. It is a
    three-field shape, and exporting it would add a symbol this major version
    has to support forever in exchange for nothing a caller cannot write
    themselves.
    """

    model_config = ConfigDict(from_attributes=True)

    ar: str
    fr: str
    en: str


class _RecordModel(BaseModel):
    """Shared config for the three record models.

    ``from_attributes`` is what lets the package's **own** records be validated:
    :class:`~algeria_wilayas_communes.Commune` is a frozen dataclass, not a dict,
    and ``CommuneModel.model_validate(commune)`` has to work for the round-trip
    test to mean anything. Zod gets this for free because its records are plain
    objects.

    Unknown keys are ignored rather than rejected, which is ``z.object``'s
    default too: a record carrying a field from a newer dataset version should
    validate against an older model.
    """

    model_config = ConfigDict(from_attributes=True)


class CommuneModel(_RecordModel):
    """A :class:`~algeria_wilayas_communes.Commune` record, field for field.

    **``Optional`` on ``postal_code`` is load-bearing.** 48 of the 1541 communes
    have no postal code in the reference data; without it, validating
    ``get_communes()`` fails on exactly those 48.
    ``tests/test_pydantic.py`` validates all 1541 to pin it.

    Field names are ``snake_case``, matching the dataclass this mirrors -
    ``postal_code``, not ``postalCode``. A JSON body produced by the npm package
    is camelCase and will not validate as-is; that is the same boundary the rest
    of the Python surface draws, and converting keys is the caller's business.

    Example:
        >>> CommuneModel.model_validate(
        ...     {
        ...         "id": "19-ain-azel-ain-lahdjar",
        ...         "wilaya": 19,
        ...         "daira": "19-ain-azel",
        ...         "name": {"ar": "عين الحجر", "fr": "Ain Lahdjar", "en": "Ain Lahdjar"},
        ...         "postal_code": "19018",
        ...     }
        ... ).postal_code
        '19018'

        A record straight out of the package validates, holes included:

        >>> from algeria_wilayas_communes import get_commune
        >>> CommuneModel.model_validate(get_commune("32-sidi-ameur-sidi-ameur")).postal_code is None
        True
    """

    id: str
    wilaya: WilayaCode
    daira: str
    name: _NameModel
    # `Optional[...]`, and NOT `PostalCode | None` as UP045 suggests: pydantic
    # *evaluates* these annotations when it builds the model, so
    # `from __future__ import annotations` does not make PEP 604 safe here the
    # way it does everywhere else in the package. `Annotated[...] | None` raises
    # TypeError on 3.9, and the floor is 3.9 (ADR-014). Local mypy cannot catch
    # this - it refuses `python_version = 3.9` and checks at 3.10+.
    postal_code: Optional[PostalCode] = None  # noqa: UP045


class DairaModel(_RecordModel):
    """A :class:`~algeria_wilayas_communes.Daira` record, field for field.

    Example:
        >>> DairaModel.model_validate(
        ...     {
        ...         "id": "19-ain-azel",
        ...         "wilaya": 19,
        ...         "name": {"ar": "عين أزال", "fr": "Ain Azel", "en": "Ain Azel"},
        ...         "commune_count": 4,
        ...     }
        ... ).commune_count
        4
    """

    id: str
    wilaya: WilayaCode
    name: _NameModel
    commune_count: Annotated[int, Field(strict=True, gt=0)]


class WilayaModel(_RecordModel):
    """A :class:`~algeria_wilayas_communes.Wilaya` record - including the derived
    ``code_text`` and the reform's ``parent_wilaya``.

    **``parent_wilaya`` carries one distinction fewer than its TypeScript
    counterpart, and that is deliberate.** Zod's ``parentWilaya`` is
    ``.nullable().optional()`` because TypeScript can tell *absent* (codes 1..58:
    the question does not apply) from *present and null* (59..69: it applies and
    the mère is not yet sourced from Loi 26-06). A dataclass field cannot be
    absent, so :class:`~algeria_wilayas_communes.Wilaya` already collapses both
    onto ``None`` and tells them apart by ``code <= 58``; this model mirrors the
    dataclass, not the interface. Use
    ``algeria_wilayas_communes._indexes.is_pre_reform_wilaya`` - or just
    ``code <= 58`` - to recover the distinction. See ADR-005 and ADR-006.

    Example:
        >>> WilayaModel.model_validate(
        ...     {
        ...         "code": 19,
        ...         "code_text": "19",
        ...         "name": {"ar": "سطيف", "fr": "Setif", "en": "Setif"},
        ...         "daira_count": 20,
        ...         "commune_count": 60,
        ...     }
        ... ).parent_wilaya is None
        True
    """

    code: WilayaCode
    #: The zero-padded code, e.g. ``"06"``. ASCII digits, per :data:`PostalCode`.
    code_text: Annotated[str, Field(strict=True, pattern=r"^[0-9]{2}$")]
    name: _NameModel
    daira_count: Annotated[int, Field(strict=True, gt=0)]
    commune_count: Annotated[int, Field(strict=True, gt=0)]
    parent_wilaya: Optional[WilayaCode] = None  # noqa: UP045 — see CommuneModel


class AddressModel(BaseModel):
    """A submitted Algerian postal address, validated **against the dataset**
    rather than merely against a shape.

    This is the recipe most people arrive at this module for. Beyond the field
    shapes it enforces three cross-field facts:

    1. the commune actually belongs to the submitted wilaya;
    2. the commune actually belongs to the submitted daira;
    3. the postal code matches the commune's own - **unless the commune is one of
       the 48 with no postal code in the dataset**, in which case the check is
       skipped. Rejecting a person's input because our data has a hole would be a
       bug, not validation.

    Four design points worth keeping, all inherited from ``addressSchema``:

    * **One ``model_validator``, not three chained field validators.** It is what
      lets every failure attach to the *right field* and lets several failures be
      reported at once, which is what makes this usable behind a form.
    * **Membership is checked with the wilaya-scoped lookup and matched on id.**
      38 commune names repeat across wilayas (``Sidi Ameur`` in 32 and 68,
      ``Souk El Had`` in 35 and 48), so a name is not a key.
    * **The postal code is never used to derive the commune.** 17 postal codes
      are shared by more than one commune, so a code alone does not identify one.
    * ``postal_code`` is **required** here, unlike on :class:`CommuneModel` - a
      record may have a hole; a form asking a person for their address should
      not.

    Example:
        >>> address = AddressModel.model_validate(
        ...     {
        ...         "wilaya": 19,
        ...         "daira": "19-ain-azel",
        ...         "commune": "19-ain-azel-ain-lahdjar",
        ...         "postal_code": "19018",
        ...         "line1": "12 Rue des Freres Bouchama",
        ...     }
        ... )
        >>> address.commune
        '19-ain-azel-ain-lahdjar'

        The same commune submitted under Alger, with the failure on the field
        that is actually wrong:

        >>> from pydantic import ValidationError
        >>> try:
        ...     AddressModel.model_validate(
        ...         {
        ...             "wilaya": 16,
        ...             "daira": "19-ain-azel",
        ...             "commune": "19-ain-azel-ain-lahdjar",
        ...             "postal_code": "19018",
        ...             "line1": "12 Rue des Freres Bouchama",
        ...         }
        ...     )
        ... except ValidationError as error:
        ...     print([issue["loc"] for issue in error.errors()])
        [('commune',)]
    """

    wilaya: WilayaCode
    daira: Annotated[str, Field(strict=True, min_length=1)]
    commune: Annotated[str, Field(strict=True, min_length=1)]
    postal_code: PostalCode
    line1: Annotated[str, Field(strict=True, min_length=1, max_length=200)]

    @model_validator(mode="after")
    def _check_against_the_dataset(self) -> AddressModel:
        """Run the three cross-field checks, reporting every failure at once.

        The data import lives **inside** the validator, not at module scope, for
        the reason the whole of ``_indexes`` exists: importing this module must
        not parse 592 KB of commune data, and a model that is only ever used for
        its JSON schema should read nothing at all.

        Raising a ``ValidationError`` built with ``from_exception_data`` rather
        than a plain ``ValueError`` is what buys the per-field ``loc``. A
        ``ValueError`` out of an "after" validator is reported against the whole
        model, which is the one property of ``addressSchema`` the docs call
        load-bearing: a form library needs to know *which input* to mark.
        """
        from ._api import get_communes_of_wilaya

        issues: list[InitErrorDetails] = []
        commune = next(
            (c for c in get_communes_of_wilaya(self.wilaya) if c.id == self.commune),
            None,
        )

        if commune is None:
            issues.append(
                {
                    "type": PydanticCustomError(
                        "commune_not_in_wilaya",
                        "Commune {commune} does not belong to wilaya {wilaya}",
                        {"commune": self.commune, "wilaya": self.wilaya},
                    ),
                    "loc": ("commune",),
                    "input": self.commune,
                }
            )
        else:
            if commune.daira != self.daira:
                issues.append(
                    {
                        "type": PydanticCustomError(
                            "daira_mismatch",
                            "Commune {name} is in daira {actual}, not {submitted}",
                            {
                                "name": commune.name.fr,
                                "actual": commune.daira,
                                "submitted": self.daira,
                            },
                        ),
                        "loc": ("daira",),
                        "input": self.daira,
                    }
                )
            # The 48 communes with no postal code in the reference data are
            # exempt: our gap must not become the user's error.
            if commune.postal_code is not None and commune.postal_code != self.postal_code:
                issues.append(
                    {
                        "type": PydanticCustomError(
                            "postal_code_mismatch",
                            "Expected {expected} for {name}",
                            {"expected": commune.postal_code, "name": commune.name.fr},
                        ),
                        "loc": ("postal_code",),
                        "input": self.postal_code,
                    }
                )

        if issues:
            raise ValidationError.from_exception_data(type(self).__name__, issues)
        return self
