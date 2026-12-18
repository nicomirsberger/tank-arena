"""Zentrale Pfade und Konstanten."""
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
RECORDINGS_DIR = REPO_ROOT / 'data' / 'recordings'
MODELS_DIR = REPO_ROOT / 'models'

# ACHTUNG: Hier den eigenen Spielernamen aus dem Spiel eintragen (genau so geschrieben),
# damit die eigenen Aufzeichnungen als Trainingsdaten erkannt werden.
OWNER_NAME = 'Spieler'

RUNNER_CMD = ['node', str(REPO_ROOT / 'server' / 'headless' / 'runner.js')]

ACTION_COUNT = 18


def _label(index):
    """Index = turn*6 + move*2 + fire (turn: 0 keine/1 links/2 rechts; move: 0 keine/1 vor/2 zurück)."""
    turn, rest = divmod(index, 6)
    move, fire = divmod(rest, 2)
    parts = [['', 'links', 'rechts'][turn], ['', 'vor', 'zurück'][move], 'Feuer' if fire else '']
    return '+'.join(p for p in parts if p) or 'nichts'


ACTION_LABELS = [_label(i) for i in range(ACTION_COUNT)]
