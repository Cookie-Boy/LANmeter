"""TEST ONLY: volatile OpenAPI-validating receiver; no production storage/UI.
Run from the repo root with the contract-check venv. Ctrl+C stops it.
"""
import argparse
import json
import re
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import yaml
from jsonschema import Draft202012Validator, FormatChecker
from check_contract import measurement_rules

DOCS = Path(__file__).resolve().parents[1]
SPEC = yaml.safe_load((DOCS / 'openapi.yaml').read_text(encoding='utf-8'))

def check(name, value):
    Draft202012Validator({'$ref': '#/components/schemas/' + name,
                         'components': SPEC['components']}, format_checker=FormatChecker()).validate(value)
    if name == 'Measurement':
        measurement_rules(value)

def now():
    return datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--bind', default='127.0.0.1', help='explicit local IPv4, for LAN use laptop IPv4')
    parser.add_argument('--port', type=int, default=18081)
    parser.add_argument('--output', type=Path, default=Path('/tmp/lanmeter-received.jsonl'))
    args = parser.parse_args()
    nodes, receipts = {}, {}
    with args.output.open('a', encoding='utf-8', buffering=1) as output:
        class Handler(BaseHTTPRequestHandler):
            def log_message(self, fmt, *values):
                pass

            def reply(self, status, value):
                body = json.dumps(value, ensure_ascii=False).encode()
                self.send_response(status)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def error(self, status, code, message):
                self.reply(status, {'code': code, 'message': message[:512] or code})

            def handle_payload(self, method):
                self.connection.settimeout(5)
                match = re.fullmatch(r'/api/v1/nodes/([^/]+)(/measurements)?', self.path)
                if not match or (method == 'PUT') != (match[2] is None):
                    return self.error(404, 'NODE_NOT_FOUND', 'Unknown test endpoint')
                node_id = match[1]
                try:
                    check('Uuid', node_id)
                    size = int(self.headers.get('Content-Length', '-1'))
                    if size < 0:
                        raise ValueError('Content-Length required')
                    if size > 262144:
                        return self.error(413, 'PAYLOAD_TOO_LARGE', 'Body exceeds 256 KiB')
                    if self.headers.get_content_type() != 'application/json':
                        return self.error(415, 'UNSUPPORTED_MEDIA_TYPE', 'application/json required')
                    value = json.loads(self.rfile.read(size))
                    check('NodeInfo' if method == 'PUT' else 'Measurement', value)
                except Exception as exc:
                    return self.error(400, 'BAD_REQUEST', str(exc))
                at = now()
                status = 200
                if method == 'PUT':
                    previous = nodes.get(node_id)
                    state = {'nodeId': node_id, 'info': value, 'registeredAt': previous['registeredAt'] if previous else at,
                             'lastSourceAddress': self.client_address[0],
                             'lastReceivedAt': previous['lastReceivedAt'] if previous else None,
                             'freshness': 'no_data', 'latest': previous['latest'] if previous else None}
                    if state['lastReceivedAt']:
                        age = (datetime.fromisoformat(at.replace('Z', '+00:00')) - datetime.fromisoformat(state['lastReceivedAt'].replace('Z', '+00:00'))).total_seconds()
                        state['freshness'] = 'fresh' if age <= 30 else 'stale'
                    nodes[node_id] = state
                    response = {'evaluatedAt': at, 'staleAfterSeconds': 30, 'node': state}
                    check('NodeDetail', response)
                else:
                    if node_id not in nodes:
                        return self.error(404, 'NODE_NOT_FOUND', 'Test receiver restarted or node unregistered')
                    key = (node_id, value['measurementId'])
                    if key in receipts:
                        old, response = receipts[key]
                        if old != value:
                            return self.error(409, 'MEASUREMENT_CONFLICT', 'ID already used with different content')
                    else:
                        status = 201
                        response = {'measurementId': value['measurementId'], 'receivedAt': at}
                        check('Receipt', response)
                        receipts[key] = (value, response)
                        nodes[node_id].update(lastReceivedAt=at, latest={'receivedAt': at, 'measurement': value}, freshness='fresh')
                record = {'receivedAt': at, 'method': method, 'nodeId': node_id, 'status': status, 'payload': value}
                line = json.dumps(record, ensure_ascii=False)
                output.write(line + '\n')
                print(line, flush=True)
                self.reply(status, response)

            def do_PUT(self):
                self.handle_payload('PUT')

            def do_POST(self):
                self.handle_payload('POST')

        server = HTTPServer((args.bind, args.port), Handler)
        print(f'TEST ONLY receiver http://{args.bind}:{args.port}; JSONL={args.output}; volatile state; Ctrl+C to stop', flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            server.server_close()

if __name__ == '__main__':
    main()
