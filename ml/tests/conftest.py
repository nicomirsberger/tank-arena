import pytest

from tankml.config import REPO_ROOT


@pytest.fixture
def fixture_path():
    return REPO_ROOT / 'test' / 'fixtures' / 'fixture_recording.jsonl'


def _owner_like(fixture_file):
    """Fixture-Aufnahme: Soldat 2 als „Besitzer“, aufgeteilt in künstliche Partien (für Train/Val/Test)."""
    from tankml.io import load_recording
    d = load_recording(fixture_file).samples.copy()
    d['match'] = 'm' + (d['t'] // 3).astype(int).astype(str)
    return d[d['name'] == 'Bot Soldat 2'].reset_index(drop=True)


@pytest.fixture(scope='session')
def owner_frames():
    """(owner_df, aug_df) für Selbstspiel-Tests; aug_df leer."""
    import pandas as pd
    owner = _owner_like(REPO_ROOT / 'test' / 'fixtures' / 'fixture_recording.jsonl')
    return owner, pd.DataFrame(columns=owner.columns)


@pytest.fixture(scope='session')
def tiny_mirror(tmp_path_factory, owner_frames):
    """Kleines, echtes Mirror-Modell (aus der Fixture trainiert und exportiert)."""
    from tankml.export import export_mlp, load_exported
    from tankml.model import train_mlp
    from tankml.prepare import build_dataset
    ds = build_dataset(owner_frames[0], seed=1)
    clf = train_mlp(ds, hidden=(8,), max_iter=50, alpha=1e-4)
    path = tmp_path_factory.mktemp('mirror') / 'mirror.json'
    export_mlp(clf, ds.features, ds.mean, ds.std, path, {'name': 'mirror'})
    return load_exported(path)
