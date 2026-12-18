"""Disposable stage-4 UI stand. Production JAR, isolated file H2, ready Linux collector.
Interactive commands: start-collector, stop-collector, start-server, stop-server,
register-no-data (explicit test registration, no fabricated metrics), snapshot, quit.
All child processes are stopped on quit/EOF. Browser testing is performed separately.
"""
import argparse
import json
import os
import signal
import subprocess
import time
import urllib.request
import urllib.error
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
ROOT = Path(__file__).resolve().parents[2]

def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--output', type=Path, required=True)
    p.add_argument('--port', type=int, default=18084)
    p.add_argument('--bind', default='127.0.0.1')
    args = p.parse_args()
    out = args.output.resolve(); out.mkdir(parents=True, exist_ok=True)
    if any(out.iterdir()): raise SystemExit('Use a new empty directory')
    http = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    origin = f'http://127.0.0.1:{args.port}'
    processes, streams, evidence = [], [], []
    server = collector = None
    starts = 0
    def get(path):
        with http.open(origin+path, timeout=5) as r: return json.load(r)
    def spawn(command, name, env=None):
        log = (out/name).open('a'); streams.append(log)
        child = subprocess.Popen(command, cwd=ROOT, env=env, stdout=log, stderr=subprocess.STDOUT); processes.append(child)
        return child
    def stop(child, collect=False):
        if child and child.poll() is None:
            child.send_signal(signal.SIGINT if collect else signal.SIGTERM)
            try: child.wait(timeout=12)
            except subprocess.TimeoutExpired: child.kill(); child.wait(); raise RuntimeError('Forced child termination')
    def start_server():
        nonlocal starts
        starts += 1
        env = os.environ.copy(); env.update(LANMETER_BIND_ADDRESS=args.bind, LANMETER_PORT=str(args.port),
            LANMETER_DB_URL=f'jdbc:h2:file:{out}/data/lanmeter', LANMETER_STALE_AFTER_SECONDS='30',
            LANMETER_RETENTION_DAYS='7', LANMETER_CLEANUP_INTERVAL_MS='3600000')
        java = str(Path(os.environ['JAVA_HOME'])/'bin/java')
        child = spawn([java,'-jar',str(ROOT/'server/build/libs/lanmeter-server.jar')], f'server-{starts}.txt', env)
        until = time.monotonic()+25
        while time.monotonic()<until:
            if child.poll() is not None: raise RuntimeError('Server failed; inspect log')
            try:
                if get('/api/health')['status']=='UP': return child
            except (OSError,urllib.error.URLError): pass
            time.sleep(.15)
        raise RuntimeError('Server start timeout')
    def snapshot():
        nodes = get('/api/v1/nodes'); evidence.append({'schema':'NodeList','body':nodes})
        for n in nodes['items']:
            base='/api/v1/nodes/'+n['nodeId'];evidence.append({'schema':'NodeDetail','body':get(base)})
            now=datetime.now(timezone.utc); stamp=lambda t:t.isoformat(timespec='milliseconds').replace('+00:00','Z')
            q=urllib.parse.urlencode({'from':stamp(now-timedelta(hours=1)),'to':stamp(now),'limit':1000})
            evidence.append({'schema':'History','body':get(base+'/measurements?'+q)})
        (out/'responses.jsonl').write_text(''.join(json.dumps(x,ensure_ascii=False)+'\n' for x in evidence))
        print(json.dumps({'nodes':[(n['nodeId'],n['info']['hostname'],n['freshness']) for n in nodes['items']]},ensure_ascii=False),flush=True)
    try:
        server=start_server(); print(f'READY {origin}',flush=True)
        for command in iter(input,'quit'):
            if command=='start-collector':
                if collector and collector.poll() is None: raise RuntimeError('Collector already active')
                collector=spawn([str(ROOT/'collector/bin/collector-linux-amd64'),'--server',origin,'--interval','5s','--state-file',str(out/'node-id')],'collector.txt')
            elif command=='stop-collector': stop(collector,True)
            elif command=='stop-server': stop(server)
            elif command=='start-server': server=start_server()
            elif command=='register-no-data':
                node_id=str(uuid.uuid4());info={'hostname':'Проверка без измерений','os':'linux','osVersion':None,'architecture':'amd64','logicalCpuCount':None,'collectorVersion':'test-registration'}
                req=urllib.request.Request(origin+'/api/v1/nodes/'+node_id,data=json.dumps(info).encode(),method='PUT',headers={'Content-Type':'application/json'})
                with http.open(req) as r: value=json.load(r)
                (out/'test-node-id').write_text(node_id); evidence.append({'schema':'NodeDetail','body':value})
                print('TEST REGISTRATION '+node_id,flush=True)
            elif command=='snapshot': snapshot()
            else: print('Unknown command',flush=True)
            print('OK '+command,flush=True)
    except EOFError: pass
    finally:
        stop(collector,True); stop(server)
        for child in processes:
            if child.poll() is None: stop(child)
        for stream in streams: stream.close()
        (out/'processes.json').write_text(json.dumps({'allStopped':all(p.poll() is not None for p in processes),'exitCodes':[p.returncode for p in processes]},indent=2)+'\n')
if __name__=='__main__': main()
