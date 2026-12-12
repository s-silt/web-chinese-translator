import { execFileSync } from 'node:child_process'
import { expect, it } from 'vitest'

const pythonBin = process.platform === 'win32' ? 'python' : 'python3'
const hasPython = (() => {
  try {
    execFileSync(pythonBin, ['--version'], { stdio: 'ignore', timeout: 3_000 })
    return true
  } catch {
    return false
  }
})()

it.skipIf(!hasPython)(
  'enforces loopback bearer authentication and bounds transcription uploads before loading a model',
  () => {
    const script = [
      'import http.client, runpy, threading',
      'm = runpy.run_path("scripts/video-trans/colab-asr-server.py")',
      'with m["LocalServer"](0, None, b"fixture-token") as server:',
      '    worker = threading.Thread(target=server.serve_forever, daemon=True)',
      '    worker.start()',
      '    def call(method, path, headers=None, body=None):',
      '        conn = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=3)',
      '        conn.request(method, path, body=body, headers=headers or {})',
      '        reply = conn.getresponse()',
      '        reply.read()',
      '        conn.close()',
      '        return reply.status',
      '    auth = {"Authorization": "Bearer fixture-token"}',
      '    try:',
      '        assert call("GET", "/health") == 401',
      '        assert call("GET", "/health", auth) == 200',
      '        assert call("POST", "/v1/audio/transcriptions", auth, b"") == 413',
      '        assert call("POST", "/v1/audio/transcriptions", {**auth, "Content-Type":"text/plain"}, b"x") == 415',
      '        assert call("POST", "/not-a-route", auth, b"x") == 404',
      '        assert server.server_address[0] == "127.0.0.1"',
      '    finally:',
      '        server.shutdown()',
      '        worker.join()',
      'print("PASS")',
    ].join('\n')
    expect(
      execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['-B', '-c', script], {
        encoding: 'utf8',
        timeout: 10_000,
      }).trim(),
    ).toBe('PASS')
  },
)
