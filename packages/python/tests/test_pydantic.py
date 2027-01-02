"""``algeria_wilayas_communes.pydantic`` - the optional validation models.

Skipped whole when pydantic is not installed, which is the normal state of a
``pip install algeria-wilayas-communes`` checkout: the extra names a tested
version range, it is not wiring the package needs. CI installs it.

What is *not* here is the import-purity check - that lives in
``test_pydantic_isolation.py``, because it has to run precisely when this module
is skipped.

The headline test is :meth:`TestTheShippedDataValidates.test_every_commune`:
2168 records through the models they claim to describe. A schema that does not
accept the library's own output is a schema nobody should trust with input.
"""

from __future__ import annotations

import pytest

pytest.importorskip("pydantic", reason="the optional [pydantic] extra is not installed")

from pydantic import TypeAdapter, ValidationError

from algeria_wilayas_communes import (
    get_communes,
    get_dairas,
    get_wilayas,
)
from algeria_wilayas_communes.pydantic import (
    AddressModel,
    CommuneModel,
    DairaModel,
    PostalCode,
    WilayaCode,
    WilayaModel,
)

wilaya_codes = TypeAdapter(WilayaCode)
postal_codes = TypeAdapter(PostalCode)

#: A real address, correct in every field. Every invalid case below is this one
#: with a single field changed, so a failure names the field that changed.
GOOD_ADDRESS = {
    "wilaya": 19,
    "daira": "19-ain-azel",
    "commune": "19-ain-azel-ain-lahdjar",
    "postal_code": "19018",
    "line1": "12 Rue des Freres Bouchama",
}


def _locs(error: ValidationError) -> list[tuple[object, ...]]:
    return [issue["loc"] for issue in error.errors()]


class TestWilayaCode:
    """Numbers 1..69, and nothing else."""

    @pytest.mark.parametrize("code", [1, 6, 19, 58, 59, 69])
    def test_accepts_every_real_code(self, code: int) -> None:
        assert wilaya_codes.validate_python(code) == code

    def test_accepts_all_sixty_nine(self) -> None:
        assert [wilaya_codes.validate_python(w.code) for w in get_wilayas()] == [
            w.code for w in get_wilayas()
        ]

    @pytest.mark.parametrize("bad", [0, 70, -19, 100])
    def test_rejects_codes_outside_the_range(self, bad: int) -> None:
        with pytest.raises(ValidationError):
            wilaya_codes.validate_python(bad)

    def test_rejects_the_padded_string(self) -> None:
        # The v1 -> v2 migration trap. `"19"` is code_text, a display form, and
        # pydantic's default lax mode would happily coerce it - which is why
        # every field in the module is strict.
        with pytest.raises(ValidationError):
            wilaya_codes.validate_python("19")
        with pytest.raises(ValidationError):
            wilaya_codes.validate_python("06")

    def test_rejects_a_bool(self) -> None:
        # bool is a subclass of int, so `1 <= True <= 69` is true. `is_wilaya_code`
        # excludes it explicitly and so must this, or `True` validates as Adrar.
        with pytest.raises(ValidationError):
            wilaya_codes.validate_python(True)

    def test_rejects_a_float_that_happens_to_be_whole(self) -> None:
        with pytest.raises(ValidationError):
            wilaya_codes.validate_python(19.0)

    def test_the_json_schema_is_a_range_not_an_enum(self) -> None:
        # A readable schema is the main thing pydantic gives that zod's
        # 69-literal union does not.
        assert wilaya_codes.json_schema() == {"type": "integer", "minimum": 1, "maximum": 69}


class TestPostalCode:
    """Five ASCII digits, as a string. Shape only - never membership."""

    @pytest.mark.parametrize("code", ["19018", "06000", "00000", "99999"])
    def test_accepts_a_five_digit_string(self, code: str) -> None:
        assert postal_codes.validate_python(code) == code

    def test_accepts_a_code_that_is_not_in_the_dataset(self) -> None:
        # Shape and membership are different questions. `find_by_postal_code`
        # answers the second; this must not pretend to.
        assert postal_codes.validate_python("12345") == "12345"

    @pytest.mark.parametrize(
        "bad",
        ["1901", "190180", "1e5", "19 018", " 19018", "19018 ", "19018\n", "abcde", ""],
    )
    def test_rejects_anything_else(self, bad: str) -> None:
        with pytest.raises(ValidationError):
            postal_codes.validate_python(bad)

    def test_rejects_eastern_arabic_numerals(self) -> None:
        # `\d` is Unicode-aware in Python's re AND in pydantic's regex engine, so
        # this is what the explicit [0-9] class buys - in a library whose dataset
        # is half Arabic, it is not a hypothetical.
        with pytest.raises(ValidationError):
            postal_codes.validate_python("\u0661\u0666\u0660\u0660\u0660")

    def test_rejects_a_number(self) -> None:
        # 19018 as an int has already lost the leading zero "06000" needs.
        with pytest.raises(ValidationError):
            postal_codes.validate_python(19018)

    def test_rejects_none(self) -> None:
        # Nullability belongs on the record, not on the scalar: a form asking a
        # person for their postal code should require one.
        with pytest.raises(ValidationError):
            postal_codes.validate_python(None)


class TestTheShippedDataValidates:
    """Every record the package hands out must validate against its own model.

    ``from_attributes`` is what makes this possible at all - the records are
    frozen dataclasses, not dicts.
    """

    def test_every_commune(self) -> None:
        assert [CommuneModel.model_validate(c).id for c in get_communes()] == [
            c.id for c in get_communes()
        ]

    def test_every_daira(self) -> None:
        assert len([DairaModel.model_validate(d) for d in get_dairas()]) == 558

    def test_every_wilaya(self) -> None:
        assert len([WilayaModel.model_validate(w) for w in get_wilayas()]) == 69

    def test_the_forty_eight_postal_holes_validate(self) -> None:
        # Without Optional on postal_code this is exactly the set that fails.
        holes = [c for c in get_communes() if c.postal_code is None]
        assert len(holes) == 48
        assert all(CommuneModel.model_validate(c).postal_code is None for c in holes)

    def test_a_commune_missing_its_postal_code_key_entirely(self) -> None:
        # The field defaults to None, so a dict that simply omits it validates -
        # the record model is for data, not for a form.
        payload = {
            "id": "19-ain-azel-ain-lahdjar",
            "wilaya": 19,
            "daira": "19-ain-azel",
            "name": {"ar": "x", "fr": "Ain Lahdjar", "en": "Ain Lahdjar"},
        }
        assert CommuneModel.model_validate(payload).postal_code is None

    def test_a_commune_with_a_wilaya_that_does_not_exist(self) -> None:
        payload = {
            "id": "70-nowhere-nowhere",
            "wilaya": 70,
            "daira": "70-nowhere",
            "name": {"ar": "x", "fr": "Nowhere", "en": "Nowhere"},
            "postal_code": "70000",
        }
        with pytest.raises(ValidationError) as caught:
            CommuneModel.model_validate(payload)
        assert _locs(caught.value) == [("wilaya",)]

    def test_counts_must_be_positive(self) -> None:
        with pytest.raises(ValidationError):
            DairaModel.model_validate(
                {
                    "id": "19-ain-azel",
                    "wilaya": 19,
                    "name": {"ar": "x", "fr": "Ain Azel", "en": "Ain Azel"},
                    "commune_count": 0,
                }
            )

    def test_code_text_must_be_the_two_digit_form(self) -> None:
        payload = {
            "code": 6,
            "code_text": "6",
            "name": {"ar": "x", "fr": "Bejaia", "en": "Bejaia"},
            "daira_count": 19,
            "commune_count": 52,
        }
        with pytest.raises(ValidationError) as caught:
            WilayaModel.model_validate(payload)
        assert _locs(caught.value) == [("code_text",)]


class TestAddressModel:
    """Validated against the dataset, not merely against a shape."""

    def test_a_correct_address_passes(self) -> None:
        address = AddressModel.model_validate(GOOD_ADDRESS)
        assert address.commune == "19-ain-azel-ain-lahdjar"
        assert address.postal_code == "19018"

    def test_the_commune_must_belong_to_the_wilaya(self) -> None:
        # The same real commune submitted under Alger. The failure attaches to
        # `commune`, which is what a form library needs to mark the right input.
        bad = {**GOOD_ADDRESS, "wilaya": 16}
        with pytest.raises(ValidationError) as caught:
            AddressModel.model_validate(bad)
        assert _locs(caught.value) == [("commune",)]
        assert "does not belong to wilaya 16" in str(caught.value)

    def test_the_commune_must_belong_to_the_daira(self) -> None:
        bad = {**GOOD_ADDRESS, "daira": "19-setif"}
        with pytest.raises(ValidationError) as caught:
            AddressModel.model_validate(bad)
        assert _locs(caught.value) == [("daira",)]

    def test_the_postal_code_must_match_the_commune(self) -> None:
        bad = {**GOOD_ADDRESS, "postal_code": "16000"}
        with pytest.raises(ValidationError) as caught:
            AddressModel.model_validate(bad)
        assert _locs(caught.value) == [("postal_code",)]
        assert "Expected 19018" in str(caught.value)

    def test_two_wrong_fields_are_both_reported(self) -> None:
        # One model_validator rather than chained field validators is what buys
        # this: a form shows every mistake at once instead of one per round-trip.
        bad = {**GOOD_ADDRESS, "daira": "19-setif", "postal_code": "16000"}
        with pytest.raises(ValidationError) as caught:
            AddressModel.model_validate(bad)
        assert _locs(caught.value) == [("daira",), ("postal_code",)]

    def test_an_unknown_commune_id_fails_on_commune_alone(self) -> None:
        # No daira or postal_code issue piled on: without a commune there is
        # nothing to compare them against, and three errors for one mistake is
        # noise.
        bad = {**GOOD_ADDRESS, "commune": "19-ain-azel-nowhere"}
        with pytest.raises(ValidationError) as caught:
            AddressModel.model_validate(bad)
        assert _locs(caught.value) == [("commune",)]

    def test_a_commune_with_no_postal_code_exempts_the_check(self) -> None:
        # Our data has 48 holes. Rejecting a person's input because of one would
        # be a bug, not validation.
        hole = next(c for c in get_communes() if c.postal_code is None)
        address = AddressModel.model_validate(
            {
                "wilaya": hole.wilaya,
                "daira": hole.daira,
                "commune": hole.id,
                "postal_code": "00000",
                "line1": "a street",
            }
        )
        assert address.postal_code == "00000"

    def test_the_postal_code_is_required(self) -> None:
        missing = {key: value for key, value in GOOD_ADDRESS.items() if key != "postal_code"}
        with pytest.raises(ValidationError) as caught:
            AddressModel.model_validate(missing)
        assert _locs(caught.value) == [("postal_code",)]

    @pytest.mark.parametrize("field", ["daira", "commune", "line1"])
    def test_empty_strings_are_rejected(self, field: str) -> None:
        with pytest.raises(ValidationError) as caught:
            AddressModel.model_validate({**GOOD_ADDRESS, field: ""})
        assert (field,) in _locs(caught.value)

    def test_line1_is_capped(self) -> None:
        with pytest.raises(ValidationError) as caught:
            AddressModel.model_validate({**GOOD_ADDRESS, "line1": "x" * 201})
        assert _locs(caught.value) == [("line1",)]
        assert AddressModel.model_validate({**GOOD_ADDRESS, "line1": "x" * 200}).line1

    def test_a_shape_failure_short_circuits_the_dataset_checks(self) -> None:
        # The "after" validator never runs if a field did not parse, so a bad
        # wilaya code reports itself rather than "commune not in wilaya '19'".
        with pytest.raises(ValidationError) as caught:
            AddressModel.model_validate({**GOOD_ADDRESS, "wilaya": "19"})
        assert _locs(caught.value) == [("wilaya",)]

    def test_every_commune_in_the_dataset_round_trips_as_an_address(self) -> None:
        # One address per wilaya, built from real records: the cross-field rules
        # must agree with the data everywhere, not just for Setif.
        seen: set[int] = set()
        for commune in get_communes():
            if commune.wilaya in seen:
                continue
            seen.add(commune.wilaya)
            AddressModel.model_validate(
                {
                    "wilaya": commune.wilaya,
                    "daira": commune.daira,
                    "commune": commune.id,
                    "postal_code": commune.postal_code or "00000",
                    "line1": "a street",
                }
            )
        assert len(seen) == 69


class TestTheSurface:
    """What is exported is a permanent liability, so it is stated explicitly."""

    def test_all_is_the_six_zod_exports(self) -> None:
        from algeria_wilayas_communes import pydantic as module

        assert module.__all__ == [
            "AddressModel",
            "CommuneModel",
            "DairaModel",
            "PostalCode",
            "WilayaCode",
            "WilayaModel",
        ]
        assert all(hasattr(module, name) for name in module.__all__)

    def test_the_name_model_stays_internal(self) -> None:
        # zod keeps nameSchema unexported for the same reason: a three-field
        # shape is not worth a symbol supported forever.
        from algeria_wilayas_communes import pydantic as module

        assert "NameModel" not in module.__all__
        assert not hasattr(module, "NameModel")

    def test_a_json_schema_can_be_produced_without_reading_the_data(self) -> None:
        # The models are usable as documentation/OpenAPI input; only
        # AddressModel's cross-field rules touch the dataset, and only when
        # something is actually validated.
        assert CommuneModel.model_json_schema()["title"] == "CommuneModel"
        assert AddressModel.model_json_schema()["required"] == [
            "wilaya",
            "daira",
            "commune",
            "postal_code",
            "line1",
        ]
