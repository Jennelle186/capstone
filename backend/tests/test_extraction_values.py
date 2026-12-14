"""normalize_extracted_value: Gemini's answer as stored for a submission.

The behaviour matches what extraction_service did inline before it was moved into this shared helper.
"""
from app.utils.extraction_values import normalize_extracted_value

RATING = {
    "key": "conduct",
    "options": [
        {"value": "5", "label": "Excellent"},
        {"value": "4", "label": "Very Good"},
    ],
}


def test_an_option_label_becomes_its_stored_value_ignoring_case():
    assert normalize_extracted_value(RATING, "Excellent") == "5"
    assert normalize_extracted_value(RATING, "very good") == "4"


def test_an_answer_that_is_already_a_stored_value_is_kept():
    assert normalize_extracted_value(RATING, "4") == "4"


def test_a_label_match_wins_over_a_value_match():
    field = {"options": [{"value": "b", "label": "a"}, {"value": "a", "label": "Other"}]}
    assert normalize_extracted_value(field, "A") == "b"


def test_an_answer_matching_no_option_is_unchanged():
    assert normalize_extracted_value(RATING, "Good") == "Good"


def test_a_field_without_options_is_unchanged():
    assert normalize_extracted_value({"key": "name"}, "Juan Dela Cruz") == "Juan Dela Cruz"


def test_a_date_picker_answer_in_us_format_becomes_iso():
    field = {"ui_component": "date_picker"}
    assert normalize_extracted_value(field, "8/5/2010") == "2010-08-05"
    assert normalize_extracted_value(field, "12/25/2009") == "2009-12-25"


def test_dates_are_left_alone_when_not_a_date_picker_or_not_mm_dd_yyyy():
    assert normalize_extracted_value({"ui_component": "text_input"}, "8/5/2010") == "8/5/2010"
    assert normalize_extracted_value({"ui_component": "date_picker"}, "2010-08-05") == "2010-08-05"
    assert normalize_extracted_value({"ui_component": "date_picker"}, "8/5/10") == "8/5/10"


def test_an_empty_answer_stays_empty():
    assert normalize_extracted_value(RATING, "") == ""
    assert normalize_extracted_value({"ui_component": "date_picker"}, "") == ""
