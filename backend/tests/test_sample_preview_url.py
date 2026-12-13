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


# Through the real route, so the admin guard on the endpoint is tested too.

@pytest.fixture
def make_client():
    from contextlib import asynccontextmanager
    from unittest.mock import AsyncMock

    from fastapi.testclient import TestClient

    from app.api import app
    from app.auth import get_current_user
    from app.database import get_db_session

    original_lifespan = app.router.lifespan_context

    @asynccontextmanager
    async def noop_lifespan(_app):
        yield

    def _make(claims):
        async def override_user():
            return claims

        async def override_db():
            yield AsyncMock()

        app.dependency_overrides[get_current_user] = override_user
        app.dependency_overrides[get_db_session] = override_db
        app.router.lifespan_context = noop_lifespan
        return TestClient(app)

    yield _make

    app.dependency_overrides.clear()
    app.router.lifespan_context = original_lifespan


@pytest.mark.parametrize("role", ["adviser", "student"])
def test_route_refuses_anyone_who_is_not_an_admin(make_client, role):
    key = f"{_prefix()}kept/form.pdf"

    with patch.object(es_router, "blob_exists", MagicMock(return_value=True)) as exists, \
         patch.object(es_router, "generate_presigned_url", MagicMock(return_value="https://signed.example/x")) as presign:
        client = make_client({"role": role, "sub": f"clerk_{role}"})
        response = client.get("/api/admin/extraction-schemas/samples/url", params={"file_id": key})

    assert response.status_code == 403
    exists.assert_not_called()
    presign.assert_not_called()


def test_route_gives_an_admin_the_link(make_client):
    key = f"{_prefix()}kept/form.pdf"

    with patch.object(es_router, "blob_exists", MagicMock(return_value=True)), \
         patch.object(es_router, "generate_presigned_url", MagicMock(return_value="https://signed.example/x")):
        client = make_client({"role": "admin", "sub": "clerk_admin"})
        response = client.get("/api/admin/extraction-schemas/samples/url", params={"file_id": key})

    # Reaching this handler (not /{schema_id}) is shown by the signed link in the answer.
    assert response.status_code == 200
    assert response.json() == {"url": "https://signed.example/x", "expires_in": es_router.SAMPLE_URL_EXPIRES_IN}


def test_route_rejects_a_key_longer_than_the_limit(make_client):
    client = make_client({"role": "admin", "sub": "clerk_admin"})
    response = client.get("/api/admin/extraction-schemas/samples/url", params={"file_id": "a" * 513})

    assert response.status_code == 422
