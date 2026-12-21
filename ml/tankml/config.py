"""Zentrale Pfade und Konstanten."""
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
RECORDINGS_DIR = REPO_ROOT / 'data' / 'recordings'
MODELS_DIR = REPO_ROOT / 'models'

# ACHTUNG: Hier den eigenen Spielernamen aus dem Spiel eintragen (genau so geschrieben),
# damit die eigenen Aufzeichnungen als Trainingsdaten erkannt werden.
OWNER_NAME = 'Nico'

RUNNER_CMD = ['node', str(REPO_ROOT / 'server' / 'headless' / 'runner.js')]

# Muss zu FEATURES_VERSION in server/bots/features.js passen (Test: test_upgrade.py).
# Ältere Aufzeichnungen werden beim Laden automatisch neu berechnet (siehe tankml.io).
FEATURES_VERSION = 2
# Neu berechnete Kopien älterer Aufzeichnungen (data/ ist nicht im Git); Umgebungsvariable TANKML_CACHE_DIR ändert das.
DEFAULT_CACHE_DIR = REPO_ROOT / 'data' / 'cache' / f'features-v{FEATURES_VERSION}'

ACTION_COUNT = 18


def _label(index):
    """Index = turn*6 + move*2 + fire (turn: 0 keine/1 links/2 rechts; move: 0 keine/1 vor/2 zurück)."""
    turn, rest = divmod(index, 6)
    move, fire = divmod(rest, 2)
    parts = [['', 'links', 'rechts'][turn], ['', 'vor', 'zurück'][move], 'Feuer' if fire else '']
    return '+'.join(p for p in parts if p) or 'nichts'


ACTION_LABELS = [_label(i) for i in range(ACTION_COUNT)]

# --- Hyperparameter (zentral; werden als meta.hyperparams in die exportierten Modelle geschrieben) ---
SEED = 0   # Zufallsstartwert für Netz-Initialisierung, Aufteilung und Selbstspiel

# Mirror-MLP. alpha: L2-Regularisierung – ohne sie lernt das Netz die Trainingspartien auswendig und rät auf neuen
# Partien schlechter als „immer vor“ (Kreuzvalidierung über die eigenen Partien: alpha 0.0001 -> 25 %, 1 -> 31 %,
# 3 -> 35 % Genauigkeit bei 32 % Basislinie). class_weight_power p: jede Zeile bekommt zusätzlich das Gewicht
# (n / (k * n_c))^p – 0 = keine Klassengewichte, 1 = voll balanciert (seltene Aktionen wie Feuern zählen mehr).
# Werte aus der Hyperparameter-Suche (train_mirror.py --tune, 36 Kombinationen, 5-fache CV ohne die Testpartien):
# beste Kombination alpha 3, (64, 64), p 0,5 mit CV-Macro-F1 0,374; mit p 0 höchstens 0,331 (models/mirror_tuning.csv).
MLP_PARAMS = {'hidden': (64, 64), 'alpha': 3.0, 'learning_rate_init': 0.001, 'max_iter': 200,
              'class_weight_power': 0.5}

# Elite-Selbstspiel (tankml.selfplay; dort mit Erklärung je Wert als Modulkonstanten verfügbar).
SELFPLAY_PARAMS = {'half_life': 1.0, 'window': 3.0, 'beta': 0.5, 'w_max': 20.0, 'self_share': 0.5,
                   'keep_rounds': 3, 'rounds': 10, 'matches': 200, 'seconds': 60, 'bench': 40,
                   'move_min_share': 0.5,
                   # Kandidaten im Selbstspiel ohne Klassengewichte: sonst verstärkt sich das Feuern doppelt (Gewicht der
                   # Abschuss-Züge × Klassengewicht) und die Kandidaten schießen weit über das erlaubte Band hinaus.
                   'class_weight_power': 0.0}
