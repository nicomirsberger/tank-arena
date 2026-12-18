import warnings

import pytest

from tankml.config import ACTION_LABELS
from tankml.io import BASE_COLUMNS, load_all, load_recording


def test_load_fixture(fixture_path):
    rec = load_recording(fixture_path)
    names = rec.header['featureNames']
    assert len(rec.samples) > 0
    assert list(rec.samples.columns) == BASE_COLUMNS + names
    assert rec.result is not None
    assert len(rec.snaps) > 0 and len(rec.events) > 0


def test_truncated_file(fixture_path, tmp_path):
    lines = fixture_path.read_text(encoding='utf-8').splitlines()
    cut = tmp_path / 'cut.jsonl'
    cut.write_text('\n'.join(lines[:-1]) + '\n' + lines[-1][:20], encoding='utf-8')
    with pytest.warns(UserWarning, match='unvollständig'):
        rec = load_recording(cut)
    assert rec.result is None and len(rec.samples) > 0


def test_missing_result_clean(fixture_path, tmp_path):
    lines = fixture_path.read_text(encoding='utf-8').splitlines()
    p = tmp_path / 'noresult.jsonl'
    p.write_text('\n'.join(lines[:-1]) + '\n', encoding='utf-8')
    with warnings.catch_warnings():
        warnings.simplefilter('error')
        assert load_recording(p).result is None


def test_load_all_empty(tmp_path):
    recs, df = load_all(tmp_path)
    assert recs == [] and df.empty and list(df.columns) == BASE_COLUMNS
    assert load_all(tmp_path / 'gibt-es-nicht')[1].empty


def test_load_all_fixture(fixture_path, tmp_path):
    (tmp_path / 'a.jsonl').write_bytes(fixture_path.read_bytes())
    recs, df = load_all(tmp_path)
    assert len(recs) == 1 and len(df) == len(recs[0].samples)


def test_action_labels():
    assert ACTION_LABELS[0] == 'nichts'
    assert ACTION_LABELS[1] == 'Feuer'
    assert ACTION_LABELS[14] == 'rechts+vor'
    assert ACTION_LABELS[1 * 6 + 1 * 2 + 1] == 'links+vor+Feuer'
    assert len(set(ACTION_LABELS)) == 18


def test_load_all_skips_corrupt_file_with_warning(fixture_path, tmp_path):
    (tmp_path / 'a.jsonl').write_bytes(fixture_path.read_bytes())
    (tmp_path / 'b_kaputt.jsonl').write_text('{"type":"sample","t":0}\nkein json\n', encoding='utf-8')
    (tmp_path / 'c_binaer.jsonl').write_bytes(b'\xff\xfe\x00kaputt')
    with pytest.warns(UserWarning) as record:
        recs, df = load_all(tmp_path)
    assert len(recs) == 1 and len(df) == len(recs[0].samples)
    msgs = [str(w.message) for w in record if 'übersprungen' in str(w.message)]
    assert any('b_kaputt.jsonl' in m for m in msgs) and any('c_binaer.jsonl' in m for m in msgs)
