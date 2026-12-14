from __future__ import annotations

from typing import Any


def normalize_extracted_value(field_def: dict[str, Any], value: str) -> str:
    """Turn Gemini's answer into the value stored for a submission.

    An answer that matches an option's label, or failing that its value (ignoring case), becomes that
    option's stored value. A date_picker answer written MM/DD/YYYY becomes YYYY-MM-DD. Anything else is
    returned unchanged. Real extraction and Live File Testing both use this, so a test shows the same
    values, and computes the same computed fields, as a real submission.
    """
    options = field_def.get("options") or []
    if options:
        matched = next(
            (o["value"] for o in options if o.get("label", "").lower() == value.lower()),
            next(
                (o["value"] for o in options if o.get("value", "").lower() == value.lower()),
                None,
            ),
        )
        if matched:
            value = matched

    if field_def.get("ui_component") == "date_picker" and value and "/" in value:
        parts = value.split("/")
        if len(parts) == 3 and len(parts[2]) == 4:
            value = f"{parts[2]}-{parts[0].zfill(2)}-{parts[1].zfill(2)}"

    return value
