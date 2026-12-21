"""Python-Hülle um den Node-Headless-Runner (JSON-Zeilen über stdin/stdout)."""
import json
import subprocess
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from threading import Thread

from .config import RUNNER_CMD


class Simulator:
    """Ein langlebiger Runner-Prozess. Als Kontextmanager benutzen."""

    def __init__(self, cmd=None):
        self._proc = subprocess.Popen(list(cmd or RUNNER_CMD), stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                      stderr=subprocess.PIPE, text=True, bufsize=1)
        self._err = deque(maxlen=40)
        self._err_thread = Thread(target=self._drain_stderr, daemon=True)
        self._err_thread.start()

    def _drain_stderr(self):
        for line in self._proc.stderr:
            self._err.append(line.rstrip())

    def _stderr_tail(self):
        return '\n'.join(self._err)

    def _dead_error(self):
        self._proc.wait(timeout=5)
        self._err_thread.join(timeout=1)  # restliche stderr-Zeilen einsammeln
        return RuntimeError(f'Runner-Prozess ist beendet (Code {self._proc.returncode}). {self._stderr_tail()}')

    def _send(self, cmd):
        if self._proc.poll() is not None:
            raise self._dead_error()
        try:
            self._proc.stdin.write(json.dumps(cmd) + '\n')
            self._proc.stdin.flush()
            line = self._proc.stdout.readline()
        except (BrokenPipeError, OSError):
            line = ''
        if not line:
            raise self._dead_error()
        res = json.loads(line)
        if not res.get('ok'):
            raise RuntimeError(f'Runner-Fehler: {res.get("error")} {self._stderr_tail()}'.strip())
        return res

    @staticmethod
    def _options(models_dir, map_style):
        opts = {}
        if models_dir is not None:
            opts['modelsDir'] = str(models_dir)
        if map_style is not None:
            opts['mapStyle'] = map_style
        return opts

    def match(self, bots, seed, seconds=120, mode='ffa', models_dir=None, map_style=None):
        return self._send({'cmd': 'match', 'seed': int(seed), 'mode': mode, 'seconds': seconds, 'bots': bots,
                           **self._options(models_dir, map_style)})

    def record(self, bots, seed, out, seconds=120, mode='ffa', models_dir=None, map_style=None):
        return self._send({'cmd': 'record', 'seed': int(seed), 'mode': mode, 'seconds': seconds,
                           'bots': bots, 'out': str(out), **self._options(models_dir, map_style)})

    def refeaturize(self, inp, out):
        return self._send({'cmd': 'refeaturize', 'in': str(inp), 'out': str(out)})['samples']

    def map(self, jobs):
        """Jobs (Dicts mit bots, seed, optional seconds/mode) nacheinander ausführen.
        Ein Job mit ``out`` wird aufgezeichnet (``record``), sonst nur gespielt (``match``)."""
        return [self.record(**job) if 'out' in job else self.match(**job) for job in jobs]

    def close(self):
        if self._proc.poll() is None:
            try:
                self._proc.stdin.write(json.dumps({'cmd': 'quit'}) + '\n')
                self._proc.stdin.flush()
                self._proc.wait(timeout=5)
            except (BrokenPipeError, OSError, subprocess.TimeoutExpired):
                self._proc.kill()
                self._proc.wait()
        for pipe in (self._proc.stdin, self._proc.stdout):
            try:
                pipe.close()
            except OSError:
                pass
        self._err_thread.join(timeout=2)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()


class SimulatorPool:
    """Mehrere Runner-Prozesse; `map` verteilt die Jobs und behält die Reihenfolge."""

    def __init__(self, n=2, cmd=None):
        self._sims = [Simulator(cmd) for _ in range(max(1, int(n)))]

    def map(self, jobs):
        jobs = list(jobs)
        chunks = [jobs[i::len(self._sims)] for i in range(len(self._sims))]
        with ThreadPoolExecutor(len(self._sims)) as ex:
            parts = list(ex.map(lambda sc: sc[0].map(sc[1]), zip(self._sims, chunks)))
        out = [None] * len(jobs)
        for i, part in enumerate(parts):
            out[i::len(self._sims)] = part
        return out

    def match(self, *args, **kwargs):
        return self._sims[0].match(*args, **kwargs)

    def close(self):
        for s in self._sims:
            s.close()

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()
