"""Hilfsfunktionen für Tests: Bot-Aufzeichnungen in "eigene" Aufzeichnungen umwandeln."""
import json
import shutil
from pathlib import Path

from tankml.config import REPO_ROOT

FIXTURE = REPO_ROOT / 'test' / 'fixtures' / 'fixture_recording.jsonl'
OWNER = 'Tester'


def make_owner_recordings(src_dir, owner, tank_id=1):
    """Schreibt jede *.jsonl in `src_dir` so um, dass Panzer `tank_id` der menschliche Spieler `owner` ist."""
    for path in sorted(Path(src_dir).glob('*.jsonl')):
        out = []
        for line in path.read_text(encoding='utf-8').splitlines():
            if not line.strip():
                continue
            obj = json.loads(line)
            kind = obj.get('type')
            if kind == 'header':
                for p in obj['players']:
                    if p['id'] == tank_id:
                        p.update(name=owner, kind='human', level=None)
            elif kind == 'snap':
                for t in obj['tanks']:
                    if t['id'] == tank_id:
                        t.update(name=owner, kind='human', level=None)
            elif kind == 'sample' and obj['tank'] == tank_id:
                obj.update(name=owner, kind='human', level=None)
            out.append(json.dumps(obj))
        path.write_text('\n'.join(out) + '\n', encoding='utf-8')


def write_recordings(d, n=7, tiny=True):
    """`n` Kopien der Fixture (= `n` Partien) plus eine Partie mit nur 5 auswertbaren Zeilen; Panzer 2 = Besitzer."""
    d.mkdir(parents=True, exist_ok=True)
    for i in range(n):
        shutil.copy(FIXTURE, d / f'm{i}.jsonl')
    if tiny:
        lines = FIXTURE.read_text(encoding='utf-8').splitlines()
        keep, samples = [lines[0]], 0
        for line in lines[1:]:
            obj = json.loads(line)
            if obj.get('type') == 'sample' and obj['tank'] == 2 and obj['t'] > 2.15 and samples < 6:   # nach Spawnschutz
                keep.append(line)
                samples += 1
        (d / 'tiny.jsonl').write_text('\n'.join(keep) + '\n', encoding='utf-8')
    make_owner_recordings(d, OWNER, tank_id=2)
    return d
