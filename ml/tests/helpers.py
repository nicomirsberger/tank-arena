"""Hilfsfunktionen für Tests: Bot-Aufzeichnungen in "eigene" Aufzeichnungen umwandeln."""
import json
from pathlib import Path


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
