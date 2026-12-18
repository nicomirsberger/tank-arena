"""Selbstspiel-Evolution (CEM / (mu, lambda)-Strategie) für den Elite-Bot."""
import copy

import numpy as np

SOLDIER = {'policy': 'rules', 'level': 'soldier'}


def flatten(model):
    """Alle Gewichte und Biases (Schicht für Schicht) als ein Vektor."""
    parts = []
    for L in model['layers']:
        parts.append(np.asarray(L['W'], dtype=float).ravel())
        parts.append(np.asarray(L['b'], dtype=float).ravel())
    return np.concatenate(parts)


def unflatten(model, vec):
    """Kopie von `model` mit den Gewichten aus `vec`."""
    vec = np.asarray(vec, dtype=float)
    out = copy.deepcopy(model)
    pos = 0
    for L in out['layers']:
        W, b = np.asarray(L['W']), np.asarray(L['b'])
        L['W'] = vec[pos:pos + W.size].reshape(W.shape).tolist()
        pos += W.size
        L['b'] = vec[pos:pos + b.size].tolist()
        pos += b.size
    if pos != vec.size:
        raise ValueError(f'Vektorlänge {vec.size} passt nicht zum Modell ({pos}).')
    return out


def _duel_score(bot):
    return bot['kills'] - bot['deaths'] + 0.2 * bot['hits'] / max(bot['shots'], 1)


def _fitnesses(models, sim, opponents, seeds, seconds):
    """Alle Kandidaten in einem Rutsch auswerten (damit ein Pool parallel arbeiten kann)."""
    per = len(opponents) * len(seeds)
    jobs = []
    for m in models:
        cand = {'policy': 'mlp', 'model': m}   # wie im Spiel: Aktion gezogen (Temperatur 1), nicht greedy
        jobs += [{'bots': [cand, opp], 'seed': s, 'seconds': seconds} for opp in opponents for s in seeds]
    res = sim.map(jobs)
    return [float(np.mean([_duel_score(r['result']['bots'][0]) for r in res[i * per:(i + 1) * per]]))
            for i in range(len(models))]


def fitness(model, sim, opponents, seeds, seconds=60):
    """Mittelwert über Duelle (Gegner x Seeds): Kills - Tode + 0,2 * Treffer/Schüsse.
    `opponents` sind Bot-Beschreibungen für den Runner (z. B. Soldat oder {'policy':'mlp','model':...})."""
    if not opponents or not seeds:
        raise ValueError('Keine Gegner oder Seeds angegeben.')
    return _fitnesses([model], sim, opponents, seeds, seconds)[0]


def evolve(start_model, sim, generations=30, population=16, sigma=0.05, elite_frac=0.25, seeds_per_eval=4,
           seconds=60, rng_seed=0, on_generation=None, mirror=None):
    """CEM: um den Mittelwert Gauß-Rauschen ziehen, bewerten, Mittelwert = Schnitt der besten elite_frac.
    Gegner: Soldat, Mirror (falls vorhanden; Standard = Startmodell) und der bisher beste Elite.
    Gibt (bestes Modell, Verlauf) zurück; Verlaufszeile {gen, best, mean, std}."""
    rng = np.random.default_rng(rng_seed)
    mirror = start_model if mirror is None else mirror
    mean = flatten(start_model)
    best_model, best_fit = copy.deepcopy(start_model), -np.inf
    n_elite = max(1, int(round(population * elite_frac)))
    history = []
    for gen in range(1, generations + 1):
        opponents = [SOLDIER, {'policy': 'mlp', 'model': mirror},
                     {'policy': 'mlp', 'model': best_model}]
        seeds = [int(rng.integers(1, 2**31 - 1)) for _ in range(seeds_per_eval)]
        noise = rng.standard_normal((population, mean.size))
        cands = mean + sigma * noise
        models = [unflatten(start_model, c) for c in cands]
        fits = np.array(_fitnesses(models, sim, opponents, seeds, seconds))
        order = np.argsort(-fits)
        mean = cands[order[:n_elite]].mean(axis=0)
        # Siegerfluch vermeiden: bestes Kandidat und Amtsinhaber werden auf frischen, gleichen Seeds neu bewertet
        recheck = [int(rng.integers(1, 2**31 - 1)) for _ in range(seeds_per_eval)]
        cand_fit, inc_fit = _fitnesses([models[order[0]], best_model], sim, opponents, recheck, seconds)
        if cand_fit > inc_fit:
            best_model, best_fit = models[order[0]], float(cand_fit)
        else:
            best_fit = float(inc_fit)
        best_model = copy.deepcopy(best_model)
        best_model['meta'] = {**best_model.get('meta', {}), 'name': 'elite', 'generation': gen,
                              'fitness': best_fit}
        row = {'gen': gen, 'best': float(fits.max()), 'mean': float(fits.mean()), 'std': float(fits.std())}
        history.append(row)
        if on_generation:
            on_generation(gen, best_model, row)
    return best_model, history
