from __future__ import annotations

import asyncio
import json
import logging
import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from sqlalchemy import select

from ...database import SessionDep
from ...models import DocumentType, ExtractionSchema, ExtractionSchemaStatus
from ...rbac import require_admin
from ...schemas.extraction_schemas import (
    SandboxClassificationResult,
    SandboxExtractionResponse,
    SandboxFieldResult,
    SandboxSchemaInfo,
)
from ...services.gcp_pipeline import GcpPipelineError, classify_document, extract_fields_from_document
from ...services.gcp_storage import _admin_temp_prefix, delete_file, upload_file_bytes
from ...utils.computation import apply_computed_fields
from ...utils.extraction_values import normalize_extracted_value

logger = logging.getLogger(__name__)

router = APIRouter()

# Enough for any real schema. Stops one request from sending Gemini an unbounded prompt.
_MAX_SANDBOX_FIELDS = 500


def _parse_open_schema_fields(raw: str | None) -> list[dict] | None:
    """The fields of the schema open in the builder, sent as a JSON list.

    None when none were sent or none can be extracted, such as from a new blank draft. The test then uses
    the active schema of the document type the file is classified as, so a blank draft still shows results.
    """
    if raw is None or not raw.strip():
        return None
    try:
        parsed = json.loads(raw)
    except ValueError:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="fields_json is not valid JSON.")
    if not isinstance(parsed, list) or not all(isinstance(item, dict) for item in parsed):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="fields_json must be a list of fields.")
    if len(parsed) > _MAX_SANDBOX_FIELDS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"A schema can have at most {_MAX_SANDBOX_FIELDS} fields.",
        )
    # A field with no key cannot be extracted or saved, so it is left out here as it is on save.
    usable = [item for item in parsed if isinstance(item.get("key"), str) and item["key"].strip()]
    return usable or None


@router.post("/extractions/run", response_model=SandboxExtractionResponse)
async def run_sandbox_extraction(
    files: list[UploadFile] | None = File(default=None),
    current_user: dict = Depends(require_admin),
    db: SessionDep = None,
    fields_json: Annotated[str | None, Form()] = None,
    schema_id: Annotated[str | None, Form()] = None,
    schema_name: Annotated[str | None, Form()] = None,
    document_type_id: Annotated[str | None, Form()] = None,
):
    """Classify a test file and extract fields from it.

    With ``fields_json``, the fields are those of the schema open in the builder, saved or not, so a schema
    can be tested before it is activated. Without it, the active schema of the classified document type is used.
    """
    del current_user

    if not files:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No files provided.")

    open_schema_fields = _parse_open_schema_fields(fields_json)

    first_file = files[0]
    content = await first_file.read()
    if not content:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Uploaded file is empty.")

    temp_key = f"{_admin_temp_prefix()}{uuid.uuid4().hex}/{first_file.filename or 'upload.pdf'}"
    await asyncio.to_thread(upload_file_bytes, temp_key, content)

    try:
        # ── Classification ────────────────────────────────────────────────
        doc_types = (await db.execute(select(DocumentType))).scalars().all()

        class_result: SandboxClassificationResult
        matched_doc_type_id: str | None = None
        matched_doc_type: DocumentType | None = None

        try:
            classification = await asyncio.to_thread(classify_document, temp_key, doc_types)
            match_data = classification.get("match", {})
            type_code = match_data.get("type")
            confidence = float(match_data.get("confidence", 0.0))
            reasoning = str(match_data.get("reasoning", ""))

            if type_code:
                matched_doc_type = next(
                    (dt for dt in doc_types if dt.code == type_code),
                    None,
                )
                if matched_doc_type:
                    matched_doc_type_id = str(matched_doc_type.id)

            class_result = SandboxClassificationResult(
                document_type_id=matched_doc_type_id,
                document_type_name=matched_doc_type.name if matched_doc_type else "",
                document_type_code=type_code or "",
                confidence=confidence,
                reasoning=reasoning,
            )
        except Exception:
            logger.warning("Sandbox classification failed", exc_info=True)
            class_result = SandboxClassificationResult(failed=True)

        # ── Schema Lookup ─────────────────────────────────────────────────
        schema_info: SandboxSchemaInfo | None = None
        field_defs: list[dict] = []

        if open_schema_fields is not None:
            # The open schema's document type, named from the types already loaded for classification.
            open_type_id = (document_type_id or "").strip() or None
            open_type = next((dt for dt in doc_types if str(dt.id) == open_type_id), None) if open_type_id else None
            schema_info = SandboxSchemaInfo(
                id=(schema_id or "").strip(),
                name=(schema_name or "").strip() or "Open schema",
                source="open",
                document_type_id=open_type_id,
                document_type_name=open_type.name if open_type else "",
            )
            field_defs = open_schema_fields
        elif matched_doc_type_id:
            active_schema = (
                await db.execute(
                    select(ExtractionSchema).where(
                        ExtractionSchema.document_type_id == matched_doc_type.id,
                        ExtractionSchema.status == ExtractionSchemaStatus.ACTIVE,
                    )
                )
            ).scalar_one_or_none()

            if active_schema and active_schema.fields_json:
                schema_info = SandboxSchemaInfo(
                    id=str(active_schema.id),
                    name=active_schema.name,
                    document_type_id=matched_doc_type_id,
                    document_type_name=matched_doc_type.name,
                )
                field_defs = [dict(f) for f in active_schema.fields_json]

        # ── Field Extraction ──────────────────────────────────────────────
        fields_result: list[SandboxFieldResult] = []

        extraction_failed = False
        if field_defs:
            try:
                # Computed fields are worked out from other fields, as in a real submission, not read by Gemini.
                extractable_fields = [fd for fd in field_defs if not fd.get("is_computed")]
                extracted = (
                    await asyncio.to_thread(
                        extract_fields_from_document,
                        temp_key,
                        extractable_fields,
                    )
                    if extractable_fields
                    else {}
                )

                # apply_computed_fields works on data keyed by field id, as stored for a submission.
                # A field sent with no id gets one from its key, so it can still be looked up.
                def field_id(fd: dict) -> str:
                    return str(fd.get("id") or f"key:{fd.get('key', '')}")

                by_id: dict[str, dict] = {}
                for fd in extractable_fields:
                    gemini_result = extracted.get(fd.get("key", ""), {})
                    if isinstance(gemini_result, dict):
                        value = str(gemini_result.get("value", "") or "")
                        conf = float(gemini_result.get("confidence", 0.0) or 0.0)
                    else:
                        value = str(gemini_result) if gemini_result else ""
                        conf = 0.0
                    # Option answers become their stored values, and dates are reformatted, as in a real
                    # submission, so computed fields get the same inputs.
                    by_id[field_id(fd)] = {"value": normalize_extracted_value(fd, value), "confidence": conf}

                with_computed = apply_computed_fields(
                    [{**fd, "id": field_id(fd)} for fd in field_defs],
                    by_id,
                )

                for fd in field_defs:
                    entry = with_computed.get(field_id(fd), {})
                    value = entry.get("value", "")
                    conf = entry.get("confidence", 0.0)
                    fields_result.append(SandboxFieldResult(
                        key=fd.get("key", ""),
                        label=fd.get("description", ""),
                        type=fd.get("type", "string"),
                        value="" if value is None else str(value),
                        confidence=float(conf or 0.0),
                        is_computed=bool(fd.get("is_computed")),
                    ))
            except Exception:
                logger.warning("Sandbox field extraction failed", exc_info=True)
                extraction_failed = True
                fields_result = []  # Rows built before the failure would be an incomplete result.

        return SandboxExtractionResponse(
            classification=class_result,
            schema_info=schema_info,
            fields=fields_result,
            extraction_failed=extraction_failed,
        )

    except Exception:
        # The error itself can name storage paths or cloud project details, so it goes to the log, and the
        # page, which shows this detail in its error toast, gets a general message.
        logger.exception("Sandbox extraction failed")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="The test could not be run. Try again, and if it keeps failing, check the server logs.",
        )
    finally:
        try:
            await asyncio.to_thread(delete_file, temp_key)
        except Exception:
            pass
