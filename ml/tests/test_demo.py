import pytest

from helpers import make_owner_recordings
from tankml.demo import load_or_demo


def test_no_recordings_uses_bot_demo_in_separate_dir(tmp_path):
    empty, demo = tmp_path / 'leer', tmp_path / 'demo'
    empty.mkdir()
    recs, df, owner_df, is_demo = load_or_demo(empty, 'Testbesitzer', demo_dir=demo, seconds=5, matches=3)
    assert is_demo
    assert len(recs) == 3 and len(owner_df) > 0
    assert set(owner_df['name']) == {'Testbesitzer'} and set(owner_df['kind']) == {'human'}
    assert set(owner_df['tank']) == {1}
    assert not list(empty.iterdir()), 'Demo-Daten gehören nicht in den Aufnahmeordner'
    assert len(list(demo.glob('*.jsonl'))) == 3


def test_recordings_without_owner_raise_german_error(fixture_path, tmp_path):
    (tmp_path / 'a.jsonl').write_bytes(fixture_path.read_bytes())
    with pytest.raises(ValueError, match=r"Keine Daten für Spieler 'Ich'.*Bot Rookie 1.*OWNER_NAME"):
        load_or_demo(tmp_path, 'Ich', demo_dir=tmp_path / 'demo')
    assert not (tmp_path / 'demo').exists(), 'kein Demo-Modus, wenn es echte Aufnahmen gibt'


def test_recordings_with_owner_are_used(fixture_path, tmp_path):
    (tmp_path / 'a.jsonl').write_bytes(fixture_path.read_bytes())
    make_owner_recordings(tmp_path, 'Ich', tank_id=2)
    recs, df, owner_df, is_demo = load_or_demo(tmp_path, 'Ich', demo_dir=tmp_path / 'demo')
    assert not is_demo and len(recs) == 1
    assert set(owner_df['tank']) == {2} and len(owner_df) == (df['name'] == 'Ich').sum()
