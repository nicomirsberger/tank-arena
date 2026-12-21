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
    samples = pd.DataFrame({'t': [0.0, 60.0], 'name': [owner_name, 'Bot A'], 'kind': ['human', 'bot']})
    return SimpleNamespace(header={'startedAt': f'{date}T10:00:00Z', 'players': players}, events=ev,
                           samples=samples, result={'duration': 120})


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
    assert {k: prog['mirror'][k] for k in ('accuracy', 'top3', 'baseline')} == {'accuracy': 0.65, 'top3': 0.9, 'baseline': 0.2}
    assert prog['mirror']['macroF1'] is None   # ohne mirror_metrics.json
    assert prog['generations'] == [{'gen': 1, 'best': 1.0, 'mean': 0.5}]
    assert prog['winRates'][0]['vsSoldierCI'] == [0.4, 0.9]
    assert prog['criteria']['mirrorMet'] and prog['criteria']['eliteMet']
    out = write_progress(prog, tmp_path / 'sub' / 'progress.json')
    assert json.loads(out.read_text(encoding='utf-8')) == prog


def test_build_progress_without_models(tmp_path):
    prog = build_progress([], 'Ich', None, tmp_path)
    assert prog['mirror']['accuracy'] is None and prog['winRates'] == [] and prog['generations'] == []
    assert not prog['criteria']['mirrorMet'] and not prog['criteria']['eliteMet']


def test_owner_vs_levels_skips_levels_without_duels():
    rec = _rec('2026-12-01')
    rec.header['players'].append({'id': 4, 'name': 'Bot C', 'kind': 'bot', 'level': 'mirror'})
    df = owner_vs_levels([rec], 'Ich')
    assert set(df['level']) == {'rookie', 'soldier'}      # gegen Mirror weder Abschuss noch Tod


def test_progress_counts_only_recordings_with_owner(tmp_path):
    prog = build_progress([_rec('2026-12-01'), _rec('2026-12-02', owner_name='Andere')], 'Ich', None, tmp_path)
    assert prog['matchesRecorded'] == 1
    assert prog['hoursPlayed'] == pytest.approx(0.03, abs=0.001)   # 2 Partien wären 0,07


def test_tournament_entrants_sample_like_live(tmp_path):
    from tankml.config import REPO_ROOT
    from tankml.evaluate import tournament_entrants
    tiny = (REPO_ROOT / 'test' / 'fixtures' / 'mlp_tiny.json').read_text()
    for name in ('mirror', 'elite', 'elite_gen_1', 'elite_gen_2', 'elite_gen_10'):
        (tmp_path / f'{name}.json').write_text(tiny)
    entrants, notes = tournament_entrants(tmp_path)
    assert list(entrants) == ['rookie', 'soldier', 'mirror', 'elite'] and notes == []
    # wie im Spiel: beide ziehen ihre Aktion (greedy würde nie schießen)
    assert not entrants['mirror'].get('greedy') and not entrants['elite'].get('greedy')
    with_gen, _ = tournament_entrants(tmp_path, early_generation=True)
    assert list(with_gen) == ['rookie', 'soldier', 'mirror', 'elite_gen1', 'elite']
    missing, notes = tournament_entrants(tmp_path / 'leer')
    assert list(missing) == ['rookie', 'soldier'] and len(notes) == 2


def test_tournament_with_sampling_mirror_is_deterministic():
    from tankml.config import REPO_ROOT
    from tankml.evaluate import tournament_entrants
    entrants, _ = tournament_entrants(REPO_ROOT / 'ml' / 'tests' / 'gibt-es-nicht')
    tiny = json.loads((REPO_ROOT / 'test' / 'fixtures' / 'mlp_tiny.json').read_text())
    entrants = {'soldier': entrants['soldier'], 'mirror': {'policy': 'mlp', 'model': tiny}}
    with Simulator() as sim:
        a = tournament(sim, entrants, seeds=[1, 2], seconds=5)
        b = tournament(sim, entrants, seeds=[1, 2], seconds=5)
    pd.testing.assert_frame_equal(a, b)


def test_progress_reads_round_history(tmp_path):
    rows = [{'round': 0, 'vsSoldier': 0.1, 'vsMirror': 0.5, 'kd': 0.2, 'shotsPerMatch': 14, 'accepted': True},
            {'round': 1, 'vsSoldier': 0.2, 'vsMirror': 0.6, 'kd': 0.3, 'shotsPerMatch': 15, 'accepted': True}]
    (tmp_path / 'elite_history.json').write_text(json.dumps(rows))
    p = build_progress([], 'Nico', models_dir=tmp_path)
    assert p['eliteRounds'] == rows and p['generations'] == []


def test_progress_still_reads_old_generation_history(tmp_path):
    (tmp_path / 'elite_history.json').write_text(json.dumps([{'gen': 1, 'best': 0.1, 'mean': 0.0, 'std': 0.1}]))
    p = build_progress([], 'Nico', models_dir=tmp_path)
    assert p['generations'] == [{'gen': 1, 'best': 0.1, 'mean': 0.0}] and p['eliteRounds'] == []


def test_tournament_entrants_uses_earliest_round(tmp_path):
    from tankml.config import REPO_ROOT
    from tankml.evaluate import tournament_entrants
    tiny = (REPO_ROOT / 'test' / 'fixtures' / 'mlp_tiny.json').read_text()
    for n in ('mirror', 'elite', 'elite_round_0', 'elite_round_1', 'elite_round_2'):
        (tmp_path / f'{n}.json').write_text(tiny)
    entrants, _ = tournament_entrants(tmp_path, early_generation=True)
    assert list(entrants) == ['rookie', 'soldier', 'mirror', 'elite_round1', 'elite']


def test_build_progress_with_elo(tmp_path):
    elo = pd.DataFrame([{'entrant': 'soldier', 'elo': 1000.0, 'ci_lo': 990.0, 'ci_hi': 1010.0},
                        {'entrant': 'elite_round_3', 'elo': 1100.0, 'ci_lo': 1050.0, 'ci_hi': 1150.0}])
    prog = build_progress([], 'Ich', None, tmp_path, elo=elo)
    assert prog['elo']['ratings'][1] == {'entrant': 'elite_round_3', 'elo': 1100.0, 'ci_lo': 1050.0, 'ci_hi': 1150.0}
    assert prog['elo']['rounds'] == [{'round': 3, 'elo': 1100.0}]
    assert 'elo' not in build_progress([], 'Ich', None, tmp_path)


def test_generalization_table():
    from tankml.evaluate import generalization
    with Simulator() as sim:
        df = generalization(sim, {'rookie': ROOKIE, 'soldier': SOLDIER}, seeds=[1, 2], seconds=10)
    assert list(df.columns) == ['scenario', 'entrant', 'opponent', 'win_rate', 'kd', 'fallbacks']
    assert set(df['scenario']) == {'standard', 'open', 'dense', 'vs_camper', 'vs_random'}
    assert len(df) == 2 * 5
    assert df['win_rate'].between(0, 1).all() and (df['kd'] >= 0).all()
    assert set(df[df['scenario'] == 'vs_camper']['opponent']) == {'camper'}
    assert set(df[df['scenario'] == 'open']['opponent']) == {'soldier'}
    assert (df['fallbacks'] == 0).all()


def test_generalization_rejects_bench_overlapping_seeds():
    from tankml.evaluate import generalization
    with pytest.raises(ValueError):
        generalization(None, {'soldier': SOLDIER}, seeds=[10_000])


def test_build_progress_reads_mirror_metrics(tmp_path):
    """Macro-F1 (Test und CV Mittel ± Std) und F1 Feuern kommen aus mirror_metrics.json."""
    (tmp_path / 'mirror.json').write_text(json.dumps({'meta': {'testAccuracy': 0.64, 'testTop3': 0.9, 'baseline': 0.3}}))
    metrics = {'test': {'accuracy': 0.66, 'macro_f1': 0.31, 'fire_f1': 0.12, 'balanced_accuracy': 0.28, 'top3': 0.91},
               'cv': {'macro_f1': [0.29, 0.04], 'accuracy': [0.6, 0.05], 'fire_f1': [0.1, 0.02]},
               'cv_used_for_selection': True, 'baseline': 0.3, 'k': 5}
    (tmp_path / 'mirror_metrics.json').write_text(json.dumps(metrics))
    m = build_progress([], 'Ich', None, tmp_path)['mirror']
    assert m['accuracy'] == 0.66 and m['top3'] == 0.91 and m['baseline'] == 0.3
    assert m['macroF1'] == 0.31 and m['fireF1'] == 0.12 and m['balancedAccuracy'] == 0.28
    assert m['cvMacroF1'] == [0.29, 0.04] and m['cvAccuracy'] == [0.6, 0.05] and m['cvFireF1'] == [0.1, 0.02]
    assert m['cvUsedForSelection'] is True and m['cvFolds'] == 5


def test_build_progress_without_mirror_metrics(tmp_path):
    (tmp_path / 'mirror_metrics.json').write_text('{kaputt')
    m = build_progress([], 'Ich', None, tmp_path)['mirror']
    assert m['macroF1'] is None and m['fireF1'] is None and m['cvMacroF1'] is None
    assert m['cvUsedForSelection'] is False
    m = build_progress([], 'Ich', None, tmp_path / 'fehlt')['mirror']
    assert m['macroF1'] is None and m['accuracy'] is None
