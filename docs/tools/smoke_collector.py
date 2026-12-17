"""Bounded Linux binary smoke test against TEST receiver (about 40 seconds).
Run with the contract venv: python docs/tools/smoke_collector.py --output /tmp/lanmeter-smoke
No service installation, system changes or generated load. All children stopped in finally.
"""
import argparse
import json
import os
import signal
import socket
import subprocess
import sys
import threading
import time
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    out = args.output.resolve()
    out.mkdir(parents=True, exist_ok=True)
    state = out / 'node-id'
    received = out / 'received.jsonl'
    if received.exists() or state.exists():
        raise SystemExit('Use a new empty output directory to isolate this run')
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    children, streams, samples = [], [], []
    done = threading.Event()

    def observe():
        while not done.is_set():
            fields = Path('/proc/stat').read_text().splitlines()[0].split()[1:9]
            ticks = list(map(int, fields))
            ram = {line.split(':')[0]: int(line.split()[1]) * 1024
                   for line in Path('/proc/meminfo').read_text().splitlines() if line.startswith(('MemTotal:', 'MemFree:', 'MemAvailable:'))}
            fs = os.statvfs('/')
            samples.append({'at': time.time(), 'cpuTotal': sum(ticks), 'cpuIdle': ticks[3]+ticks[4],
                            'memory': ram, 'root': {'total': fs.f_blocks*fs.f_frsize,
                            'free': fs.f_bfree*fs.f_frsize, 'available': fs.f_bavail*fs.f_frsize}})
            done.wait(0.1)

    thread = threading.Thread(target=observe)
    thread.start()

    def spawn(command, name):
        stream = (out / name).open('a', encoding='utf-8')
        streams.append(stream)
        child = subprocess.Popen(command, cwd=ROOT, stdout=stream, stderr=subprocess.STDOUT)
        children.append(child)
        return child

    def stop(child):
        if child.poll() is None:
            child.send_signal(signal.SIGINT)
            try:
                child.wait(timeout=7)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
                raise AssertionError('Child required forced termination')
        assert child.returncode == 0, (child.args, child.returncode)

    def wait_for(predicate, timeout=18):
        until = time.monotonic() + timeout
        while time.monotonic() < until:
            if predicate():
                return
            if any(p.poll() not in (None, 0) for p in children):
                raise AssertionError('Child failed; inspect output logs')
            time.sleep(0.1)
        raise AssertionError('Timed out; inspect output logs')

    def records():
        if not received.exists():
            return []
        return [json.loads(line) for line in received.read_text().splitlines() if line]

    def posts():
        return [r for r in records() if r['method'] == 'POST']

    def receiver():
        p = spawn([sys.executable, str(ROOT/'docs/tools/test_receiver.py'), '--bind', '127.0.0.1',
                   '--port', str(port), '--output', str(received)], 'receiver.log')
        wait_for(lambda: (out/'receiver.log').exists() and (out/'receiver.log').read_text().count('TEST ONLY') >= sum('test_receiver.py' in ' '.join(x.args) for x in children))
        return p

    def collector(name):
        return spawn([str(ROOT/'collector/bin/collector-linux-amd64'), '--server', f'http://127.0.0.1:{port}',
                      '--interval', '5s', '--state-file', str(state)], name)
    try:
        recv = receiver()
        first = collector('collector-first.log')
        wait_for(lambda: len(posts()) >= 2)
        stop(first)
        uuid = state.read_text().strip()
        second = collector('collector-restart.log')
        wait_for(lambda: len(posts()) >= 3)
        assert state.read_text().strip() == uuid
        stop(recv)
        # Ensure at least one full retry window is exhausted without the receiver.
        wait_for(lambda: 'окно отправки истекло' in (out/'collector-restart.log').read_text())
        recv = receiver()
        wait_for(lambda: len(posts()) >= 5)
        stop(second)
        stop(recv)
        logs = (out/'collector-restart.log').read_text()
        assert 'HTTP 404' in logs and 'временная ошибка' in logs
        assert all(r['nodeId'] == uuid for r in records())
        comparisons = []
        for record in posts():
            m = record['payload']
            at = datetime.fromisoformat(m['measuredAt'].replace('Z', '+00:00')).timestamp()
            end = min(samples, key=lambda x: abs(x['at']-at))
            start = min(samples, key=lambda x: abs(x['at']-(at-m['cpu']['sampleDurationMs']/1000)))
            delta = end['cpuTotal']-start['cpuTotal']
            usage = 100*(1-(end['cpuIdle']-start['cpuIdle'])/delta) if delta else None
            root = next((f for f in m['filesystems'] if f['mountPoint'] == '/'), None)
            assert m['memory']['totalBytes'] == end['memory']['MemTotal']
            if root:
                assert root['totalBytes'] == end['root']['total']
            comparisons.append({'measurementId': m['measurementId'], 'cpuCollectorPercent': m['cpu']['usagePercent'],
                'cpuProcStatPercent': usage, 'sampleDurationMs': m['cpu']['sampleDurationMs'],
                'comparisonEndOffsetMs': round((end['at']-at)*1000), 'memoryCollector': m['memory'],
                'memoryProcMeminfo': end['memory'], 'rootCollector': root, 'rootStatvfs': end['root']})
        summary = {'nodeId': uuid, 'postCount': len(posts()), 'putCount': sum(r['method']=='PUT' for r in records()),
                   'uuidSurvivedRestart': True, 'outageRecovered': True, 'reregisteredAfter404': True,
                   'allChildrenExitedZero': True, 'comparisons': comparisons}
        (out/'summary.json').write_text(json.dumps(summary, indent=2)+'\n')
        print(json.dumps({k:v for k,v in summary.items() if k != 'comparisons'}, indent=2))
    finally:
        done.set()
        thread.join()
        for child in children:
            if child.poll() is None:
                child.send_signal(signal.SIGINT)
                try:
                    child.wait(timeout=7)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait()
        for stream in streams:
            stream.close()

if __name__ == '__main__':
    main()
