import pytest

from desktop.backend.common.models import TaskRequest
from desktop.backend.settings.store import SettingsStore


@pytest.mark.parametrize("route", ("conversational-agent", "correction-text=conversational-agent"))
def test_retired_conversational_route_cannot_resume(tmp_path, route):
    store = SettingsStore(tmp_path)
    request = TaskRequest(input="a.wav", stage="final-srt", llm_source="manual",
                          llm_model=[route], llm_media="text")
    result = store.validate_request(request)
    assert result and "已移除 Agent 协作" in result.message
