"""Tests for fixes found in the December 2026 admin module test pass.

- The .docx export uses A4 when a form's page setup was never saved.
- Live File Testing extracts with the schema open in the builder, works out computed fields,
  and uploads off the event loop.
- Sync fields can preview its changes (dry run) without saving them.
"""

from __future__ import annotations

import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import pytest
from docx.enum.section import WD_ORIENT
from fastapi import HTTPException

from app.models import ExtractionSchemaStatus
from app.routers.admin import extractions as sandbox_router
from app.routers.admin import forms as forms_router
from app.services.form_docx import build_form_document

ADMIN = {"sub": "clerk_admin"}


# ---------- .docx page defaults ----------------------------------------------

@pytest.mark.parametrize("page", [None, {}])
def test_docx_without_saved_page_setup_is_a4_portrait(page) -> None:
    document = {"version": 1, "title": "No page setup"}
    if page is not None:
        document["page"] = page

    section = build_form_document(document).sections[0]

    assert section.orientation == WD_ORIENT.PORTRAIT
    assert section.page_width.mm == pytest.approx(210, abs=0.5)
    assert section.page_height.mm == pytest.approx(297, abs=0.5)
    assert section.top_margin.mm == pytest.approx(14, abs=0.1)
    assert section.left_margin.mm == pytest.approx(16, abs=0.1)


# ---------- Live File Testing --------------------------------------------------

def _upload(name: str = "card.pdf", content: bytes = b"%PDF-1.4 test"):
    upload = MagicMock()
    upload.filename = name
    upload.read = AsyncMock(return_value=content)
    return upload


def _sandbox_db(doc_types=None, active_schema=None):
    doc_types = doc_types or []
    results = []

    types_result = MagicMock()
    types_result.scalars.return_value = MagicMock(all=MagicMock(return_value=doc_types))
    results.append(types_result)

    schema_result = MagicMock()
    schema_result.scalar_one_or_none.return_value = active_schema
    results.append(schema_result)

    db = AsyncMock()
    db.execute = AsyncMock(side_effect=lambda *_a, **_k: results.pop(0))
    return db


GRADE_FIELDS = [
    {"id": "f-math", "key": "math_grade", "type": "number", "description": "Math"},
    {"id": "f-sci", "key": "science_grade", "type": "number", "description": "Science"},
    {
        "id": "f-total",
        "key": "total_grade",
        "type": "number",
        "description": "Total",
        "is_computed": True,
        "computation": {"operation": "sum", "dependencies": ["f-math", "f-sci"]},
    },
]


async def _run_sandbox(db, *, fields_json=None, schema_id=None, schema_name=None, extracted=None, classification=None):
    extract = MagicMock(return_value=extracted or {})
    classify = MagicMock(return_value=classification or {"match": {}})
    upload = MagicMock()
    with (
        patch.object(sandbox_router, "upload_file_bytes", upload),
        patch.object(sandbox_router, "delete_file", MagicMock()),
        patch.object(sandbox_router, "classify_document", classify),
        patch.object(sandbox_router, "extract_fields_from_document", extract),
        patch.object(sandbox_router, "_admin_temp_prefix", return_value="tmp/"),
    ):
        response = await sandbox_router.run_sandbox_extraction(
            [_upload()],
            ADMIN,
            db,
            fields_json=fields_json,
            schema_id=schema_id,
            schema_name=schema_name,
        )
    return response, extract, upload


@pytest.mark.asyncio
async def test_sandbox_uses_open_schema_fields_without_an_active_schema():
    db = _sandbox_db()

    response, extract, _ = await _run_sandbox(
        db,
        fields_json=json.dumps(GRADE_FIELDS[:2]),
        schema_name="Report Card draft",
        extracted={"math_grade": {"value": "90", "confidence": 0.9}},
    )

    assert response.schema_info is not None
    assert response.schema_info.source == "open"
    assert response.schema_info.name == "Report Card draft"
    assert response.schema_info.id == ""
    assert [f.key for f in response.fields] == ["math_grade", "science_grade"]
    assert response.fields[0].value == "90"
    # Only the document types are looked up. No active-schema query is made for an open schema.
    assert db.execute.await_count == 1
    extract.assert_called_once()


@pytest.mark.asyncio
async def test_sandbox_computes_computed_fields_instead_of_asking_gemini():
    db = _sandbox_db()

    response, extract, _ = await _run_sandbox(
        db,
        fields_json=json.dumps(GRADE_FIELDS),
        extracted={
            "math_grade": {"value": "20", "confidence": 0.9},
            "science_grade": {"value": "21", "confidence": 0.8},
            # What the document prints. The sandbox must not show this for a computed field.
            "total_grade": {"value": "173", "confidence": 0.9},
        },
    )

    sent_keys = [f["key"] for f in extract.call_args.args[1]]
    assert sent_keys == ["math_grade", "science_grade"]
    total = next(f for f in response.fields if f.key == "total_grade")
    assert total.value == "41.0"
    assert total.is_computed is True
    assert total.confidence == 1.0


@pytest.mark.asyncio
async def test_sandbox_without_open_fields_falls_back_to_the_active_schema():
    doc_type = SimpleNamespace(id=uuid4(), code="REPORT_CARD", name="Report Card")
    active = SimpleNamespace(id=uuid4(), name="Report Card v1", fields_json=GRADE_FIELDS[:1])
    db = _sandbox_db([doc_type], active)

    response, _, _ = await _run_sandbox(
        db,
        classification={"match": {"type": "REPORT_CARD", "confidence": 0.95, "reasoning": "grades"}},
        extracted={"math_grade": {"value": "88", "confidence": 0.9}},
    )

    assert response.schema_info is not None
    assert response.schema_info.source == "active"
    assert response.schema_info.name == "Report Card v1"
    assert [f.value for f in response.fields] == ["88"]


@pytest.mark.asyncio
async def test_sandbox_uploads_the_test_file_off_the_event_loop():
    db = _sandbox_db()
    calls = []

    async def fake_to_thread(func, *args, **kwargs):
        calls.append(func)
        return func(*args, **kwargs)

    with patch.object(sandbox_router.asyncio, "to_thread", side_effect=fake_to_thread):
        _, _, upload = await _run_sandbox(db, fields_json="[]")

    upload.assert_called_once()
    assert upload in calls


@pytest.mark.asyncio
@pytest.mark.parametrize("raw", ["[]", json.dumps([{"key": ""}])])
async def test_sandbox_blank_draft_falls_back_to_the_active_schema(raw):
    doc_type = SimpleNamespace(id=uuid4(), code="REPORT_CARD", name="Report Card")
    active = SimpleNamespace(id=uuid4(), name="Report Card v1", fields_json=GRADE_FIELDS[:1])
    db = _sandbox_db([doc_type], active)

    response, extract, _ = await _run_sandbox(
        db,
        fields_json=raw,
        schema_name="Untitled draft",
        classification={"match": {"type": "REPORT_CARD", "confidence": 0.95, "reasoning": "grades"}},
        extracted={"math_grade": {"value": "88", "confidence": 0.9}},
    )

    assert response.schema_info.source == "active"
    assert response.schema_info.name == "Report Card v1"
    assert [f.value for f in response.fields] == ["88"]
    extract.assert_called_once()


@pytest.mark.parametrize("raw", ["not json", json.dumps({"key": "x"}), json.dumps(["x"])])
def test_sandbox_rejects_malformed_fields_json(raw):
    with pytest.raises(HTTPException) as exc:
        sandbox_router._parse_open_schema_fields(raw)
    assert exc.value.status_code == 400


def test_sandbox_drops_fields_with_no_key():
    parsed = sandbox_router._parse_open_schema_fields(json.dumps([{"key": ""}, {"key": "name"}, {"id": "x"}]))
    assert parsed == [{"key": "name"}]


# ---------- Sync fields dry run -------------------------------------------------

def _sync_db(form):
    # The form lookup first. Any later lookup (the audit log's actor) finds no row.
    form_result = MagicMock()
    form_result.scalar_one_or_none.return_value = form
    queue = [form_result]

    def _execute(*_args, **_kwargs):
        if queue:
            return queue.pop(0)
        empty = MagicMock()
        empty.scalar_one_or_none.return_value = None
        return empty

    db = AsyncMock()
    db.add = MagicMock()
    db.execute = AsyncMock(side_effect=_execute)
    db.commit = AsyncMock()
    return db


def _linked_form(status=ExtractionSchemaStatus.ACTIVE):
    original_fields = [{"id": "f1", "key": "student_name", "type": "string"}]
    schema = SimpleNamespace(
        id=uuid4(),
        name="Admission Schema",
        status=status,
        fields_json=original_fields,
    )
    form = SimpleNamespace(id=uuid4(), document_json={"version": 1}, extraction_schema=schema)
    return form, schema, original_fields


DIFF = {
    "fields": [{"id": "f2", "key": "date_of_birth", "type": "date"}],
    "added": ["date_of_birth"],
    "updated": [],
    "removed": ["student_name"],
    "blocked_removals": [],
}


@pytest.mark.asyncio
async def test_sync_dry_run_lists_changes_without_saving():
    form, schema, original_fields = _linked_form()
    db = _sync_db(form)

    with (
        patch.object(forms_router, "document_to_fields", return_value=[]),
        patch.object(forms_router, "diff_and_merge_schema_fields", return_value=DIFF),
    ):
        response = await forms_router.sync_form_schema(form.id, ADMIN, db, dry_run=True)

    assert response.dry_run is True
    assert response.added == ["date_of_birth"]
    assert response.removed == ["student_name"]
    assert response.schema_name == "Admission Schema"
    assert response.schema_status == "active"
    assert schema.fields_json is original_fields
    db.commit.assert_not_awaited()
    db.add.assert_not_called()


@pytest.mark.asyncio
async def test_sync_without_dry_run_saves_and_names_the_schema():
    form, schema, _ = _linked_form(ExtractionSchemaStatus.DRAFT)
    db = _sync_db(form)

    with (
        patch.object(forms_router, "document_to_fields", return_value=[]),
        patch.object(forms_router, "diff_and_merge_schema_fields", return_value=DIFF),
    ):
        response = await forms_router.sync_form_schema(form.id, ADMIN, db, dry_run=False)

    assert response.dry_run is False
    assert response.schema_status == "draft"
    assert schema.fields_json == DIFF["fields"]
    db.commit.assert_awaited()


# ---------- Sync fields: confirm applies only the previewed changes ------------

@pytest.mark.asyncio
async def test_sync_confirm_with_the_previewed_changes_is_applied():
    from app.schemas.forms import SyncSchemaExpected

    form, schema, _ = _linked_form()
    db = _sync_db(form)
    expected = SyncSchemaExpected(added=["date_of_birth"], updated=[], removed=["student_name"])

    with (
        patch.object(forms_router, "document_to_fields", return_value=[]),
        patch.object(forms_router, "diff_and_merge_schema_fields", return_value=DIFF),
    ):
        response = await forms_router.sync_form_schema(form.id, ADMIN, db, dry_run=False, expected=expected)

    assert response.dry_run is False
    assert schema.fields_json == DIFF["fields"]
    db.commit.assert_awaited()


@pytest.mark.asyncio
async def test_sync_confirm_is_refused_when_the_changes_differ_from_the_preview():
    from app.schemas.forms import SyncSchemaExpected

    form, schema, original_fields = _linked_form()
    db = _sync_db(form)
    # The admin saw only the addition. Since then the form lost student_name, so the sync would also remove it.
    expected = SyncSchemaExpected(added=["date_of_birth"], updated=[], removed=[])

    with (
        patch.object(forms_router, "document_to_fields", return_value=[]),
        patch.object(forms_router, "diff_and_merge_schema_fields", return_value=DIFF),
        pytest.raises(HTTPException) as exc,
    ):
        await forms_router.sync_form_schema(form.id, ADMIN, db, dry_run=False, expected=expected)

    assert exc.value.status_code == 409
    assert exc.value.detail["preview"]["removed"] == ["student_name"]
    assert exc.value.detail["preview"]["dry_run"] is True
    assert "changed since the preview" in exc.value.detail["message"]
    assert schema.fields_json is original_fields
    db.commit.assert_not_awaited()
    db.add.assert_not_called()


def test_sync_change_comparison_ignores_order():
    from app.schemas.forms import SyncSchemaExpected

    expected = SyncSchemaExpected(added=["b", "a"], updated=[], removed=[])
    assert forms_router._same_sync_changes(expected, {"added": ["a", "b"], "updated": [], "removed": []})
    assert not forms_router._same_sync_changes(expected, {"added": ["a"], "updated": [], "removed": []})


# ---------- Live File Testing: the tested schema's document type ---------------

@pytest.mark.asyncio
async def test_sandbox_reports_the_open_schemas_document_type():
    report_card = SimpleNamespace(id=uuid4(), code="REPORT_CARD", name="Report Card")
    birth_cert = SimpleNamespace(id=uuid4(), code="PSA_BIRTH", name="PSA Birth Certificate")
    db = _sandbox_db([report_card, birth_cert])

    extract = MagicMock(return_value={})
    with (
        patch.object(sandbox_router, "upload_file_bytes", MagicMock()),
        patch.object(sandbox_router, "delete_file", MagicMock()),
        patch.object(sandbox_router, "classify_document", MagicMock(return_value={"match": {"type": "PSA_BIRTH", "confidence": 0.98}})),
        patch.object(sandbox_router, "extract_fields_from_document", extract),
        patch.object(sandbox_router, "_admin_temp_prefix", return_value="tmp/"),
    ):
        response = await sandbox_router.run_sandbox_extraction(
            [_upload()],
            ADMIN,
            db,
            fields_json=json.dumps(GRADE_FIELDS[:1]),
            schema_name="Report Card v1",
            document_type_id=str(report_card.id),
        )

    assert response.classification.document_type_id == str(birth_cert.id)
    assert response.schema_info.document_type_id == str(report_card.id)
    assert response.schema_info.document_type_name == "Report Card"


@pytest.mark.asyncio
async def test_sandbox_open_schema_without_a_document_type_reports_none():
    db = _sandbox_db()

    response, _, _ = await _run_sandbox(db, fields_json=json.dumps(GRADE_FIELDS[:1]))

    assert response.schema_info.document_type_id is None
    assert response.schema_info.document_type_name == ""


# ---------- Live File Testing prepares values like a real submission ----------

CONDUCT_FIELDS = [
    {
        "id": "f-q1",
        "key": "conduct_q1",
        "type": "string",
        "description": "Conduct Q1",
        "options": [{"value": "5", "label": "Excellent"}, {"value": "4", "label": "Very Good"}],
    },
    {
        "id": "f-q2",
        "key": "conduct_q2",
        "type": "string",
        "description": "Conduct Q2",
        "options": [{"value": "5", "label": "Excellent"}, {"value": "4", "label": "Very Good"}],
    },
    {
        "id": "f-avg",
        "key": "conduct_average",
        "type": "number",
        "description": "Average",
        "is_computed": True,
        "computation": {"operation": "average", "dependencies": ["f-q1", "f-q2"]},
    },
    {"id": "f-dob", "key": "date_of_birth", "type": "string", "description": "Birth date", "ui_component": "date_picker"},
]

CONDUCT_ANSWERS = {
    "conduct_q1": {"value": "Excellent", "confidence": 0.9},
    "conduct_q2": {"value": "very good", "confidence": 0.9},
    "date_of_birth": {"value": "8/5/2010", "confidence": 0.9},
}


@pytest.mark.asyncio
async def test_sandbox_stores_option_answers_as_values_and_computes_from_them():
    db = _sandbox_db()

    response, _, _ = await _run_sandbox(db, fields_json=json.dumps(CONDUCT_FIELDS), extracted=CONDUCT_ANSWERS)

    values = {f.key: f.value for f in response.fields}
    assert values == {
        "conduct_q1": "5",
        "conduct_q2": "4",
        "conduct_average": "4.5",
        "date_of_birth": "2010-08-05",
    }


@pytest.mark.asyncio
async def test_real_extraction_still_stores_option_values_and_iso_dates():
    """extract_single behaved like this before the conversion moved to a shared helper, and still does."""
    from app.services import extraction_service

    submission = SimpleNamespace(id=uuid4(), file_key="sub/doc.pdf", extracted_data=None, status=None, student_id=None)
    lookup = MagicMock()
    lookup.scalar_one_or_none.return_value = submission
    session = AsyncMock()
    session.execute = AsyncMock(return_value=lookup)
    session.get = AsyncMock(return_value=None)

    with (
        patch.object(extraction_service, "extract_fields_from_document", MagicMock(return_value=CONDUCT_ANSWERS)),
        patch.object(extraction_service.attributes, "flag_modified", MagicMock()),
    ):
        await extraction_service.extract_single(session, submission.id, CONDUCT_FIELDS)

    data = submission.extracted_data
    assert data["f-q1"]["value"] == "5"
    assert data["f-q2"]["value"] == "4"
    assert data["f-avg"]["value"] == "4.5"
    assert data["f-dob"]["value"] == "2010-08-05"


@pytest.mark.asyncio
async def test_sandbox_failure_does_not_show_the_internal_error_to_the_admin():
    db = AsyncMock()
    db.execute = AsyncMock(side_effect=RuntimeError("403 on gs://private-bucket/admin-temp/x for project secret-project"))

    with pytest.raises(HTTPException) as exc:
        await _run_sandbox(db)

    assert exc.value.status_code == 500
    assert "gs://" not in exc.value.detail
    assert "secret-project" not in exc.value.detail
    assert exc.value.detail == "The test could not be run. Try again, and if it keeps failing, check the server logs."



# ---------- Live File Testing reports a failed Gemini call as a failure ----------

def _failing(message="Vertex quota exceeded for project secret-project"):
    from app.services.gcp_pipeline import GcpPipelineError

    return MagicMock(side_effect=GcpPipelineError(message))


async def _run_sandbox_with(db, *, classify, extract, fields_json=None):
    with (
        patch.object(sandbox_router, "upload_file_bytes", MagicMock()),
        patch.object(sandbox_router, "delete_file", MagicMock()),
        patch.object(sandbox_router, "classify_document", classify),
        patch.object(sandbox_router, "extract_fields_from_document", extract),
        patch.object(sandbox_router, "_admin_temp_prefix", return_value="tmp/"),
    ):
        return await sandbox_router.run_sandbox_extraction([_upload()], ADMIN, db, fields_json=fields_json)


@pytest.mark.asyncio
async def test_sandbox_flags_a_failed_extraction_without_its_error_text():
    db = _sandbox_db()

    response = await _run_sandbox_with(
        db,
        classify=MagicMock(return_value={"match": {}}),
        extract=_failing(),
        fields_json=json.dumps(GRADE_FIELDS[:2]),
    )

    assert response.extraction_failed is True
    assert response.fields == []
    assert "secret-project" not in response.model_dump_json()


@pytest.mark.asyncio
async def test_sandbox_flags_a_failed_classification_separately_from_no_match():
    failed = await _run_sandbox_with(
        _sandbox_db(), classify=_failing(), extract=MagicMock(return_value={}), fields_json=json.dumps(GRADE_FIELDS[:1])
    )
    no_match = await _run_sandbox_with(
        _sandbox_db(), classify=MagicMock(return_value={"match": {}}), extract=MagicMock(return_value={}), fields_json=json.dumps(GRADE_FIELDS[:1])
    )

    assert failed.classification.failed is True
    assert no_match.classification.failed is False
    # Extraction with the open schema still ran after the failed classification.
    assert failed.extraction_failed is False
    assert [f.key for f in failed.fields] == ["math_grade"]


@pytest.mark.asyncio
async def test_sandbox_success_and_no_schema_are_not_flagged_as_failures():
    ok = await _run_sandbox_with(
        _sandbox_db(),
        classify=MagicMock(return_value={"match": {}}),
        extract=MagicMock(return_value={"math_grade": {"value": "90", "confidence": 0.9}}),
        fields_json=json.dumps(GRADE_FIELDS[:1]),
    )
    # A blank draft with no matching type: nothing to extract, which is not a failure.
    extract = MagicMock()
    nothing = await _run_sandbox_with(_sandbox_db(), classify=MagicMock(return_value={"match": {}}), extract=extract)

    assert ok.extraction_failed is False and ok.classification.failed is False
    assert nothing.extraction_failed is False and nothing.fields == []
    extract.assert_not_called()
