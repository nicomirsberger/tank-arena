"""Evaluation: Turnier, Wilson-Intervalle, K/D des Besitzers über die Zeit, progress.json."""
import json
import math
from datetime import datetime, timezone
from itertools import permutations
from pathlib import Path

import pandas as pd

from .config import MODELS_DIR

MIRROR_TARGET = 0.6
ELITE_TARGET = 0.6


def wilson_ci(wins, n, z=1.96):
    """Wilson-Konfidenzintervall für einen Anteil. Ohne Spiele: (0, 1)."""
    if n <= 0:
        return (0.0, 1.0)
    p = wins / n
    z2 = z * z
    denom = 1 + z2 / n
    centre = (p + z2 / (2 * n)) / denom
    half = z * math.sqrt(p * (1 - p) / n + z2 / (4 * n * n)) / denom
    return (max(0.0, centre - half), min(1.0, centre + half))


def tournament(sim, entrants, seeds, seconds=120, models_dir=None):
    """Jeder spielt gegen jeden Duelle auf allen Seeds, mit beiden Startplätzen (Seite A und B).
    Siege zählen über beide Startplätze zusammen. Sieger eines Duells = mehr Abschüsse; gleiche Abschüsse = Unentschieden.
    Eine Zeile je geordnetem Paar (entrant, opponent): Siege, Niederlagen, Unentschieden,
    Siegquote = Siege / Spiele (Unentschieden zählen nicht als Sieg) und Wilson-Intervall."""
    seeds = list(seeds)
    if len(entrants) < 2 or not seeds:
        raise ValueError('Mindestens zwei Teilnehmer und ein Seed nötig.')
    order = list(permutations(entrants, 2))  # (a, b): a auf Startplatz 1, b auf Platz 2
    extra = {'models_dir': str(models_dir)} if models_dir is not None else {}   # Adaptiv lädt Spiegel/Elite von dort
    jobs = [{'bots': [entrants[a], entrants[b]], 'seed': s, 'seconds': seconds, **extra} for a, b in order for s in seeds]
    results = sim.map(jobs)
    tally = {pair: [0, 0, 0] for pair in order}  # Siege, Niederlagen, Unentschieden aus Sicht des ersten
    for (a, b), res in zip([p for p in order for _ in seeds], results):
        bots = res['result']['bots']
        ka, kb = bots[0]['kills'], bots[1]['kills']
        i = 0 if ka > kb else 1 if ka < kb else 2
        tally[(a, b)][i] += 1
        tally[(b, a)][(1, 0, 2)[i]] += 1
    rows = []
    for (a, b), (w, l, d) in tally.items():
        n = w + l + d
        lo, hi = wilson_ci(w, n)
        rows.append({'entrant': a, 'opponent': b, 'wins': w, 'losses': l, 'draws': d, 'games': n,
                     'win_rate': w / n, 'ci_lo': lo, 'ci_hi': hi})
    return pd.DataFrame(rows)


GENERALIZATION_SEED_BASE = 20000   # Seeds ab hier kommen nie im Training oder Benchmark vor
SCRIPTED = {'camper': {'policy': 'scripted', 'name': 'camper'}, 'random': {'policy': 'scripted', 'name': 'random'}}
GENERALIZATION_SCENARIOS = (('standard', 'standard', 'soldier'), ('open', 'open', 'soldier'),
                            ('dense', 'dense', 'soldier'), ('vs_camper', 'standard', 'camper'),
                            ('vs_random', 'standard', 'random'))


def generalization(sim, entrants, seeds, seconds=60, models_dir=None):
    """Prüft, wie gut Teilnehmer auf unbekannte Karten und Gegner verallgemeinern (Overfitting-Check).
    Szenarien: Standardkarten (Seeds ab 20000), `open` (ohne innere Wände) und `dense` (doppelt so viele Hindernisse)
    je gegen den Soldaten, dazu Standardkarten gegen die unbekannten Gegner `camper` und `random`.
    Je Seed beide Startplätze. Eine Zeile je (Szenario, Teilnehmer): Siegquote (Unentschieden zählen nicht),
    K/D (Abschüsse / max(Tode, 1)) und `fallbacks` (Partien, deren Karte auf Standarddichte zurückfiel)."""
    if any(int(s) >= GENERALIZATION_SEED_BASE // 2 for s in seeds):
        raise ValueError('Seeds müssen < 10000 sein (sie werden um 20000 verschoben; sonst Überlappung mit Bench-Seeds).')
    seeds = [GENERALIZATION_SEED_BASE + int(s) for s in seeds]
    if not entrants or not seeds:
        raise ValueError('Mindestens ein Teilnehmer und ein Seed nötig.')
    opponents = {'soldier': {'policy': 'rules', 'level': 'soldier'}, **SCRIPTED}
    extra = {'models_dir': str(models_dir)} if models_dir is not None else {}
    cells, jobs = [], []
    for scenario, style, opp in GENERALIZATION_SCENARIOS:
        for name, spec in entrants.items():
            for s in seeds:
                for side in (0, 1):   # Startplatz des Teilnehmers
                    bots = [spec, opponents[opp]] if side == 0 else [opponents[opp], spec]
                    cells.append((scenario, name, opp, side))
                    jobs.append({'bots': bots, 'seed': s, 'seconds': seconds, 'map_style': style, **extra})
    results = sim.map(jobs)
    acc = {}
    for (scenario, name, opp, side), res in zip(cells, results):
        bots = res['result']['bots']
        mine, theirs = bots[side], bots[1 - side]
        a = acc.setdefault((scenario, name, opp), [0, 0, 0, 0, 0])   # Spiele, Siege, Abschüsse, Tode, Fallbacks
        a[0] += 1
        a[1] += mine['kills'] > theirs['kills']
        a[2] += mine['kills']
        a[3] += mine['deaths']
        a[4] += bool(res['result'].get('mapFallback'))
    rows = [{'scenario': sc, 'entrant': name, 'opponent': opp, 'win_rate': w / g, 'kd': k / max(d, 1), 'fallbacks': fb}
            for (sc, name, opp), (g, w, k, d, fb) in acc.items()]
    return pd.DataFrame(rows, columns=['scenario', 'entrant', 'opponent', 'win_rate', 'kd', 'fallbacks'])


def tournament_entrants(models_dir=MODELS_DIR, early_generation=False):
    """Teilnehmer fürs Turnier -> (entrants, Hinweise). Jeder Bot spielt so wie im Spiel:
    Mirror und Elite ziehen ihre Aktion zufällig aus den Modell-Wahrscheinlichkeiten (Temperatur 1, über den
    Seed reproduzierbar). `early_generation`: zusätzlich die früheste gespeicherte Elite-Runde
    (elite_round_N.json, N >= 1; bei älteren Läufen elite_gen_N.json) zum Vergleich."""
    models_dir = Path(models_dir)
    entrants = {'rookie': {'policy': 'rules', 'level': 'rookie'}, 'soldier': {'policy': 'rules', 'level': 'soldier'}}
    notes = []

    def load(path):
        try:
            return json.loads(path.read_text(encoding='utf-8'))
        except (OSError, ValueError) as err:
            notes.append(f'Warnung: {path} nicht lesbar ({err}), wird übersprungen.')
            return None

    for name in ('mirror', 'elite'):
        path = models_dir / f'{name}.json'
        if not path.is_file():
            notes.append(f'Hinweis: {path} fehlt, {name} nimmt nicht am Turnier teil.')
            continue
        model = load(path)
        if model is None:
            continue
        if name == 'elite' and early_generation:
            # früheste Runde >= 1 (elite_round_N.json); ältere Läufe: elite_gen_N.json
            num = lambda p: int(p.stem.rsplit('_', 1)[1])  # noqa: E731
            rounds = sorted((p for p in models_dir.glob('elite_round_*.json') if num(p) >= 1), key=num)
            if rounds:
                first = load(rounds[0]) if len(rounds) > 1 else None
                label = rounds[0].stem.replace('elite_round_', 'elite_round')
            else:
                gens = sorted(models_dir.glob('elite_gen_*.json'), key=num)
                first = load(gens[0]) if len(gens) > 1 else None
                label = gens[0].stem.replace('elite_gen_', 'elite_gen') if gens else None
            if first is not None:
                entrants[label] = {'policy': 'mlp', 'model': first}
        entrants[name] = {'policy': 'mlp', 'model': model}
    return entrants, notes


def owner_vs_levels(recs, owner):
    """K/D des Besitzers je Partie-Datum und Gegnerstufe (nur Bots; Abschüsse/Tode gegen Bots dieser Stufe)."""
    cols = ['date', 'level', 'kills', 'deaths', 'kd']
    rows = []
    for rec in recs:
        players = {p['id']: p for p in rec.header.get('players', [])}
        me = next((p['id'] for p in players.values() if p['name'] == owner), None)
        if me is None:
            continue
        date = str(rec.header.get('startedAt', ''))[:10]
        stats = {}
        for _, ev in rec.events.iterrows():
            if ev['name'] != 'kill':
                continue
            d = ev['data']
            victim, killer = players.get(d.get('victim')), players.get(d.get('killer'))
            if killer is not None and killer['id'] == me and victim is not None and victim.get('kind') == 'bot':
                stats.setdefault(victim.get('level'), [0, 0])[0] += 1
            elif victim is not None and victim['id'] == me and killer is not None and killer.get('kind') == 'bot':
                stats.setdefault(killer.get('level'), [0, 0])[1] += 1
        bot_levels = {p.get('level') for p in players.values() if p.get('kind') == 'bot'}
        for level in sorted(bot_levels | set(stats), key=str):
            k, dth = stats.get(level, [0, 0])
            if k + dth == 0:      # kein Duell gegen diese Stufe: K/D wäre bedeutungslos (nicht 0)
                continue
            rows.append({'date': date, 'level': level, 'kills': k, 'deaths': dth, 'kd': k / max(dth, 1)})
    df = pd.DataFrame(rows, columns=cols)
    return df.sort_values(['date', 'level'], kind='stable').reset_index(drop=True)


def has_owner(rec, owner):
    """True, wenn die Aufzeichnung Messwerte des Besitzers (als Mensch) enthält."""
    s = rec.samples
    if s is None or 'name' not in s.columns:
        return False
    rows = s['name'] == owner
    if 'kind' in s.columns:
        rows &= s['kind'] == 'human'
    return bool(rows.any())


def _read_json(path):
    try:
        return json.loads(Path(path).read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return None


def _num(v):
    return None if v is None or (isinstance(v, float) and math.isnan(v)) else float(v)


def _pair(v):
    """[Mittel, Std] aus der CV-Zusammenfassung oder None."""
    if isinstance(v, (list, tuple)) and len(v) == 2 and all(_num(x) is not None for x in v):
        return [float(v[0]), float(v[1])]
    return None


def mirror_summary(meta, metrics):
    """Mirror-Kennzahlen für progress.json. `meta` = models/mirror.json['meta'], `metrics` = Inhalt von
    models/mirror_metrics.json (train_mirror.py) oder None. Testwerte aus `metrics` haben Vorrang vor `meta`;
    CV-Werte sind [Mittel, Std] über die Folds. Fehlt die Datei, sind Macro-F1, F1 Feuern und CV None."""
    metrics = metrics if isinstance(metrics, dict) else {}
    test = metrics.get('test') if isinstance(metrics.get('test'), dict) else {}
    cv = metrics.get('cv') if isinstance(metrics.get('cv'), dict) else {}
    pick = lambda key, meta_key: _num(test.get(key)) if test.get(key) is not None else meta.get(meta_key)  # noqa: E731
    return {
        'accuracy': pick('accuracy', 'testAccuracy'), 'top3': pick('top3', 'testTop3'),
        'baseline': metrics['baseline'] if metrics.get('baseline') is not None else meta.get('baseline'),
        'macroF1': _num(test.get('macro_f1')), 'fireF1': _num(test.get('fire_f1')),
        'balancedAccuracy': _num(test.get('balanced_accuracy')),
        'cvMacroF1': _pair(cv.get('macro_f1')), 'cvAccuracy': _pair(cv.get('accuracy')),
        'cvFireF1': _pair(cv.get('fire_f1')),
        'cvUsedForSelection': bool(metrics.get('cv_used_for_selection', False)),
        'cvFolds': metrics.get('k'),
    }


def build_progress(recs, owner, win_table=None, models_dir=MODELS_DIR, now=None, elo=None):
    """Stellt progress.json zusammen. `win_table` = Ergebnis von tournament() (optional).
    `elo` = DataFrame (entrant, elo, ci_lo, ci_hi) aus elo_bootstrap() (optional).
    Mirror-Zahlen kommen aus models/mirror_metrics.json (falls vorhanden) und models/mirror.json (meta),
    der Elite-Verlauf aus models/elite_history.json."""
    models_dir = Path(models_dir)
    meta = ((_read_json(models_dir / 'mirror.json') or {}).get('meta')) or {}
    mirror = mirror_summary(meta, _read_json(models_dir / 'mirror_metrics.json'))
    history = _read_json(models_dir / 'elite_history.json') or []
    # Verlauf: neue Zeilen je Runde (Lernen aus Selbstspiel) oder alte je Generation (Evolution)
    generations = [{'gen': h['gen'], 'best': h['best'], 'mean': h['mean']} for h in history if 'gen' in h]
    elite_rounds = [{k: h.get(k) for k in ('round', 'vsSoldier', 'vsMirror', 'kd', 'shotsPerMatch', 'accepted')}
                    for h in history if 'round' in h]

    def cell(row):
        return None if row is None else (_num(row['win_rate']), [_num(row['ci_lo']), _num(row['ci_hi'])])

    win_rates = []
    if win_table is not None and len(win_table):
        for name in dict.fromkeys(win_table['entrant']):
            entry = {'entrant': name}
            for key, opp in (('vsSoldier', 'soldier'), ('vsMirror', 'mirror')):
                sel = win_table[(win_table['entrant'] == name) & (win_table['opponent'] == opp)]
                got = cell(sel.iloc[0]) if len(sel) else None
                entry[key], entry[key + 'CI'] = got if got else (None, None)
            win_rates.append(entry)

    own = [r for r in recs if has_owner(r, owner)]   # nur Partien, in denen der Besitzer gespielt hat
    seconds = 0.0
    for r in own:
        dur = (r.result or {}).get('duration')
        seconds += float(dur) if dur is not None else (float(r.samples['t'].max()) if len(r.samples) else 0.0)
    kd = owner_vs_levels(recs, owner)
    elite = next((w for w in win_rates if w['entrant'] == 'elite'), None)
    acc = mirror['accuracy']
    progress = {
        'generatedAt': (now or datetime.now(timezone.utc)).isoformat(),
        'matchesRecorded': len(own),
        'hoursPlayed': round(seconds / 3600, 2),
        'mirror': mirror,
        'generations': generations,
        'eliteRounds': elite_rounds,
        'winRates': win_rates,
        'ownerKd': [{'date': r.date, 'level': r.level, 'kd': round(float(r.kd), 3)} for r in kd.itertuples()],
        'criteria': {
            'mirrorTarget': MIRROR_TARGET, 'eliteTarget': ELITE_TARGET,
            'mirrorMet': acc is not None and acc >= MIRROR_TARGET,
            'eliteMet': bool(elite and elite['vsSoldier'] is not None and elite['vsMirror'] is not None
                             and elite['vsSoldier'] >= ELITE_TARGET and elite['vsMirror'] >= ELITE_TARGET),
        },
    }
    if elo is not None:
        from .elo import elo_progress
        ratings = [{'entrant': r.entrant, 'elo': _num(r.elo), 'ci_lo': _num(r.ci_lo), 'ci_hi': _num(r.ci_hi)}
                   for r in elo.itertuples()]
        progress['elo'] = {'ratings': ratings, 'rounds': elo_progress(elo.set_index('entrant')['elo'])}
    return progress


def write_progress(progress, path=None):
    path = Path(path) if path else MODELS_DIR / 'progress.json'
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(progress, indent=1, ensure_ascii=False), encoding='utf-8')
    return path
