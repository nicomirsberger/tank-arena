"""Ältere Aufzeichnungen (andere Merkmalsversion) werden beim Laden automatisch neu berechnet – in einen Cache."""
import json
import subprocess

import numpy as np

from tankml.config import FEATURES_VERSION, REPO_ROOT
from tankml.io import load_all

PREV = ['prev_left', 'prev_right', 'prev_forward', 'prev_back', 'prev_fire']


def _as_v1(src, dst):
    """Macht aus der (aktuellen) Fixture eine Aufzeichnung im alten Format ohne prev_*-Merkmale."""
    out = []
    for line in src.read_text(encoding='utf-8').splitlines():
        obj = json.loads(line)
        if obj['type'] == 'header':
            obj['featuresVersion'] = 1
            obj['featureNames'] = obj['featureNames'][:-len(PREV)]
        elif obj['type'] == 'sample':
            obj['feat'] = obj['feat'][:-len(PREV)]
        out.append(json.dumps(obj))
    dst.write_text('\n'.join(out) + '\n', encoding='utf-8')


def test_python_and_game_agree_on_features_version():
    js = subprocess.run(['node', '-e', "process.stdout.write(String(require('./server/bots/features').FEATURES_VERSION))"],
                        cwd=REPO_ROOT, capture_output=True, text=True, check=True).stdout
    assert int(js) == FEATURES_VERSION == 2


def test_old_recording_is_upgraded_into_cache_and_source_untouched(fixture_path, tmp_path, monkeypatch):
    rec, cache = tmp_path / 'rec', tmp_path / 'cache'
    rec.mkdir()
    old = rec / 'alt.jsonl'
    _as_v1(fixture_path, old)
    before = old.read_bytes()
    monkeypatch.setenv('TANKML_CACHE_DIR', str(cache))

    recs, df = load_all(rec)

    assert old.read_bytes() == before, 'Originalaufzeichnung darf nicht verändert werden'
    assert [p.name for p in cache.iterdir()] == ['alt.jsonl']
    assert recs[0].header['featuresVersion'] == FEATURES_VERSION
    assert recs[0].samples['match'].iloc[0] == 'alt'
    assert all(n in df.columns for n in PREV)
    # Gleiche Werte wie die Fixture, die das Spiel direkt aufgezeichnet bzw. berechnet hat
    _, ref = load_all(fixture_path.parent)
    cols = recs[0].header['featureNames']
    assert np.allclose(df[cols].to_numpy(float), ref[cols].to_numpy(float), atol=2e-3)

    stamp = (cache / 'alt.jsonl').stat().st_mtime_ns
    load_all(rec)  # zweites Laden nutzt den Cache
    assert (cache / 'alt.jsonl').stat().st_mtime_ns == stamp


def test_current_recordings_need_no_cache(fixture_path, tmp_path, monkeypatch):
    rec, cache = tmp_path / 'rec', tmp_path / 'cache'
    rec.mkdir()
    (rec / 'neu.jsonl').write_bytes(fixture_path.read_bytes())
    monkeypatch.setenv('TANKML_CACHE_DIR', str(cache))
    recs, _ = load_all(rec)
    assert recs[0].path == rec / 'neu.jsonl'
    assert not cache.exists()
