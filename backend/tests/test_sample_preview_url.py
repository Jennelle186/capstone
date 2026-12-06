"""The builder previews an unsaved or saved sample by its storage key.

Storage is mocked. The link is only issued for an admin sample that is still stored.
"""

from __future__ import annotations

from unittest.mock import MagicMock, patch

import pytest
from fastapi import HTTPException

from app.routers.admin import extraction_schemas as es_router
from app.services import gcp_storage


def _prefix() -> str:
    return gcp_storage._admin_sample_prefix()


@pytest.mark.asyncio
async def test_preview_refuses_a_key_that_is_not_an_admin_sample():
    with patch.object(es_router, "blob_exists", MagicMock()) as exists, \
         patch.object(es_router, "generate_presigned_url", MagicMock()) as presign:
        with pytest.raises(HTTPException) as info:
            await es_router.get_sample_url_for_key(file_id="students/private/transcript.pdf", current_user={"sub": "admin"})

    assert info.value.status_code == 400
    exists.assert_not_called()
    presign.assert_not_called()


@pytest.mark.asyncio
async def test_preview_is_404_with_a_clear_message_when_the_file_is_gone():
    key = f"{_prefix()}gone/form.pdf"

    with patch.object(es_router, "blob_exists", MagicMock(return_value=False)), \
         patch.object(es_router, "generate_presigned_url", MagicMock()) as presign:
        with pytest.raises(HTTPException) as info:
            await es_router.get_sample_url_for_key(file_id=key, current_user={"sub": "admin"})

    assert info.value.status_code == 404
    assert "no longer stored" in info.value.detail
    presign.assert_not_called()


@pytest.mark.asyncio
async def test_preview_returns_a_short_lived_link_for_a_stored_sample():
    key = f"{_prefix()}kept/form.pdf"

    with patch.object(es_router, "blob_exists", MagicMock(return_value=True)), \
         patch.object(es_router, "generate_presigned_url", MagicMock(return_value="https://signed.example/x")) as presign:
        response = await es_router.get_sample_url_for_key(file_id=key, current_user={"sub": "admin"})

    assert response.url == "https://signed.example/x"
    assert response.expires_in == es_router.SAMPLE_URL_EXPIRES_IN
    presign.assert_called_once_with(key, es_router.SAMPLE_URL_EXPIRES_IN)
