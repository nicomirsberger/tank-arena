import pytest

from tankml.config import REPO_ROOT


@pytest.fixture
def fixture_path():
    return REPO_ROOT / 'test' / 'fixtures' / 'fixture_recording.jsonl'
