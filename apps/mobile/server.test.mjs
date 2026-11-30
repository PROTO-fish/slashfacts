import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { serveStatic } from './server.mjs';

test('request URL parsing failures return 400 without interrupting /play', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'slashfacts-server-'));
  const index = '<!doctype html><title>SlashFacts</title>';
  const server = createServer((req, res) => serveStatic(req, res, root));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  });
  await writeFile(join(root, 'index.html'), index);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;

  const parse = URL.parse;
  t.mock.method(URL, 'parse', (input, base) => (
    input === '/simulate-parse-error' ? null : parse(input, base)
  ));
  const decode = globalThis.decodeURIComponent;
  t.mock.method(globalThis, 'decodeURIComponent', (input) => {
    if (input === '/simulate-decode-error') throw new URIError('Malformed URI');
    return decode(input);
  });

  for (const path of ['/simulate-parse-error', '/simulate-decode-error']) {
    const bad = await fetch(base + path);
    assert.equal(bad.status, 400, path);
    assert.equal(await bad.text(), 'Bad Request');

    const play = await fetch(`${base}/play`);
    assert.equal(play.status, 200);
    assert.equal(await play.text(), index);
  }
});
