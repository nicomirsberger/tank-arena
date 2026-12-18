import json
from types import SimpleNamespace

import pandas as pd
import pytest

from tankml.evaluate import build_progress, owner_vs_levels, tournament, wilson_ci, write_progress
from tankml.sim import Simulator

ROOKIE = {'policy': 'rules', 'level': 'rookie'}
SOLDIER = {'policy': 'rules', 'level': 'soldier'}


def test_wilson_known_values():
    lo, hi = wilson_ci(5, 10)
    assert lo == pytest.approx(0.237, abs=0.001) and hi == pytest.approx(0.763, abs=0.001)
    assert wilson_ci(0, 0) == (0.0, 1.0)
    lo, hi = wilson_ci(10, 10)
    assert hi == 1.0 and lo < 1.0


def test_tournament_rows_for_each_pair():
    with Simulator() as sim:
        df = tournament(sim, {'rookie': ROOKIE, 'soldier': SOLDIER}, seeds=[1, 2, 3, 4], seconds=30)
    assert set(zip(df['entrant'], df['opponent'])) == {('rookie', 'soldier'), ('soldier', 'rookie')}
    assert (df['games'] == 8).all()
    assert (df['wins'] + df['losses'] + df['draws'] == 8).all()
    row = df.iloc[0]
    assert row['ci_lo'] <= row['win_rate'] <= row['ci_hi']
    a, b = df.iloc[0], df.iloc[1]
    assert a['wins'] == b['losses'] and a['losses'] == b['wins']


def _rec(date, owner_name='Ich'):
    players = [{'id': 1, 'name': owner_name, 'kind': 'human', 'level': None},
               {'id': 2, 'name': 'Bot A', 'kind': 'bot', 'level': 'rookie'},
               {'id': 3, 'name': 'Bot B', 'kind': 'bot', 'level': 'soldier'}]
    ev = pd.DataFrame([
        {'t': 1, 'name': 'kill', 'data': {'victim': 2, 'killer': 1}},
        {'t': 2, 'name': 'kill', 'data': {'victim': 2, 'killer': 1}},
        {'t': 3, 'name': 'kill', 'data': {'victim': 1, 'killer': 3}},
        {'t': 4, 'name': 'shot', 'data': {'tank': 1}},
    ])
    return SimpleNamespace(header={'startedAt': f'{date}T10:00:00Z', 'players': players}, events=ev,
                           samples=pd.DataFrame({'t': [0.0, 60.0]}), result={'duration': 120})


def test_owner_vs_levels():
    df = owner_vs_levels([_rec('2026-12-01'), _rec('2026-12-02', owner_name='Andere')], 'Ich')
    assert list(df['date'].unique()) == ['2026-12-01']
    r = df.set_index('level')
    assert r.loc['rookie', 'kills'] == 2 and r.loc['rookie', 'deaths'] == 0 and r.loc['rookie', 'kd'] == 2
    assert r.loc['soldier', 'kills'] == 0 and r.loc['soldier', 'deaths'] == 1


def test_build_and_write_progress_roundtrip(tmp_path):
    (tmp_path / 'mirror.json').write_text(json.dumps({'meta': {'testAccuracy': 0.65, 'testTop3': 0.9, 'baseline': 0.2}}))
    (tmp_path / 'elite_history.json').write_text(json.dumps([{'gen': 1, 'best': 1.0, 'mean': 0.5, 'std': 0.1}]))
    table = pd.DataFrame([
        {'entrant': 'elite', 'opponent': 'soldier', 'wins': 7, 'losses': 2, 'draws': 1, 'games': 10,
         'win_rate': 0.7, 'ci_lo': 0.4, 'ci_hi': 0.9},
        {'entrant': 'elite', 'opponent': 'mirror', 'wins': 6, 'losses': 3, 'draws': 1, 'games': 10,
         'win_rate': 0.6, 'ci_lo': 0.3, 'ci_hi': 0.8}])
    prog = build_progress([_rec('2026-12-01')], 'Ich', table, tmp_path)
    assert prog['matchesRecorded'] == 1 and prog['hoursPlayed'] == pytest.approx(0.03, abs=0.001)
    assert prog['mirror'] == {'accuracy': 0.65, 'top3': 0.9, 'baseline': 0.2}
    assert prog['generations'] == [{'gen': 1, 'best': 1.0, 'mean': 0.5}]
    assert prog['winRates'][0]['vsSoldierCI'] == [0.4, 0.9]
    assert prog['criteria']['mirrorMet'] and prog['criteria']['eliteMet']
    out = write_progress(prog, tmp_path / 'sub' / 'progress.json')
    assert json.loads(out.read_text(encoding='utf-8')) == prog


def test_build_progress_without_models(tmp_path):
    prog = build_progress([], 'Ich', None, tmp_path)
    assert prog['mirror']['accuracy'] is None and prog['winRates'] == [] and prog['generations'] == []
    assert not prog['criteria']['mirrorMet'] and not prog['criteria']['eliteMet']
