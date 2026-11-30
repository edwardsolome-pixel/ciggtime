import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createUpdater } from '../src/main/updater.js';

const PAYLOAD = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(2048, 0x5a)]);
const GOOD_DIGEST = `sha256:${createHash('sha256').update(PAYLOAD).digest('hex')}`;

function manifestPayload(baseUrl, overrides = {}) {
  return {
    schemaVersion: 1,
    version: '0.3.1',
    tag: 'v0.3.1',
    releaseUrl:
      'https://github.com/edwardsolome-pixel/ciggtime/releases/tag/v0.3.1',
    asset: {
      name: 'CigTimeSetup-0.3.1.exe',
      url: `${baseUrl}/setup.exe`,
      size: PAYLOAD.length,
      sha256: GOOD_DIGEST.slice('sha256:'.length)
    },
    ...overrides
  };
}

function releasePayload(baseUrl, overrides = {}) {
  return {
    tag_name: 'v0.3.1',
    html_url: 'https://github.com/edwardsolome-pixel/ciggtime/releases/tag/v0.3.1',
    published_at: '2026-11-30T10:00:00Z',
    draft: false,
    prerelease: false,
    assets: [
      {
        name: 'Cig Time Setup 0.3.1.exe',
        browser_download_url: `${baseUrl}/setup.exe`,
        size: PAYLOAD.length,
        state: 'uploaded',
        digest: GOOD_DIGEST
      }
    ],
    ...overrides
  };
}

async function startServer(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    server,
    baseUrl: `http://127.0.0.1:${address.port}`
  };
}

function makeUpdater(baseUrl, updateDir, extra = {}) {
  const statuses = [];
  const ready = [];
  const updater = createUpdater({
    currentVersion: '0.3.0',
    updateDir,
    fetchImpl: fetch,
    apiUrl: `${baseUrl}/releases/latest`,
    manifestUrl: null,
    allowedAssetHosts: ['127.0.0.1'],
    allowHttp: true,
    onStatus: (status) => statuses.push(status),
    onReady: (status, meta) => ready.push({ status, meta }),
    logger: { error() {}, warn() {} },
    checkTimeoutMs: 5000,
    downloadTimeoutMs: 5000,
    ...extra
  });
  return { updater, statuses, ready };
}

test('updater: checks, downloads, verifies and reuses the Setup exe', async () => {
  const updateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cig-time-update-'));
  let release = null;
  const { server, baseUrl } = await startServer((req, res) => {
    if (req.url.startsWith('/update.json')) {
      res.writeHead(404);
      res.end();
      return;
    }
    if (req.url === '/releases/latest') {
      release = releasePayload(baseUrl);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(release));
      return;
    }
    if (req.url === '/setup.exe') {
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-length': String(PAYLOAD.length)
      });
      res.end(PAYLOAD);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  try {
    const { updater, statuses, ready } = makeUpdater(baseUrl, updateDir, {
      manifestUrl: `${baseUrl}/update.json`
    });
    const result = await updater.check({ trigger: 'manual' });

    assert.equal(result.phase, 'ready');
    assert.equal(result.latestVersion, '0.3.1');
    assert.equal(result.progress, 100);
    assert.equal(result.ready, true);
    assert.equal(ready.length, 1);
    assert.equal(ready[0].meta.reused, false);
    assert.ok(statuses.some((status) => status.phase === 'downloading'));

    const installer = await updater.getReadyInstaller();
    assert.ok(installer);
    assert.equal(path.dirname(installer), updateDir);
    assert.equal(await fs.readFile(installer).then((data) => data.equals(PAYLOAD)), true);

    const requestsBefore = statuses.length;
    const second = await updater.check({ trigger: 'manual' });
    assert.equal(second.phase, 'ready');
    assert.equal(statuses.length, requestsBefore);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(updateDir, { recursive: true, force: true });
  }
});

test('updater: uses the API-free release manifest and skips the API', async () => {
  const updateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cig-time-update-'));
  let apiCalls = 0;
  const { server, baseUrl } = await startServer((req, res) => {
    const pathname = new URL(req.url, baseUrl).pathname;
    if (pathname === '/update.json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(manifestPayload(baseUrl)));
      return;
    }
    if (pathname === '/setup.exe') {
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-length': String(PAYLOAD.length)
      });
      res.end(PAYLOAD);
      return;
    }
    if (pathname === '/releases/latest') {
      apiCalls += 1;
      res.writeHead(500);
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  });

  try {
    const { updater, ready } = makeUpdater(baseUrl, updateDir, {
      manifestUrl: `${baseUrl}/update.json`
    });
    const result = await updater.check({ trigger: 'manual' });

    assert.equal(result.phase, 'ready');
    assert.equal(result.latestVersion, '0.3.1');
    assert.equal(result.ready, true);
    assert.equal(apiCalls, 0);
    assert.equal(ready.length, 1);
    assert.equal(ready[0].meta.reused, false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(updateDir, { recursive: true, force: true });
  }
});

test('updater: reports no release without throwing', async () => {
  const updateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cig-time-update-'));
  const { server, baseUrl } = await startServer((_req, res) => {
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end('{"message":"Not Found"}');
  });

  try {
    const { updater } = makeUpdater(baseUrl, updateDir);
    const result = await updater.check();
    assert.equal(result.phase, 'none');
    assert.equal(result.error, null);
    assert.equal(result.ready, false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(updateDir, { recursive: true, force: true });
  }
});

test('updater: rejects a digest mismatch and removes the partial download', async () => {
  const updateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cig-time-update-'));
  const { server, baseUrl } = await startServer((req, res) => {
    if (req.url === '/releases/latest') {
      const release = releasePayload(baseUrl);
      release.assets[0].digest = `sha256:${'0'.repeat(64)}`;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(release));
      return;
    }
    if (req.url === '/setup.exe') {
      res.writeHead(200, {
        'content-length': String(PAYLOAD.length)
      });
      res.end(PAYLOAD);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  try {
    const { updater } = makeUpdater(baseUrl, updateDir);
    const result = await updater.check();
    assert.equal(result.phase, 'error');
    assert.match(result.error, /校验失败/);
    assert.equal(await updater.getReadyInstaller(), null);
    const files = await fs.readdir(updateDir);
    assert.deepEqual(files.filter((name) => /\.exe/i.test(name)), []);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(updateDir, { recursive: true, force: true });
  }
});

test('updater: refuses a release asset outside GitHub', async () => {
  const updateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cig-time-update-'));
  const { server, baseUrl } = await startServer((req, res) => {
    if (req.url === '/releases/latest') {
      const release = releasePayload(baseUrl);
      release.assets[0].browser_download_url = 'https://evil.example/setup.exe';
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(release));
      return;
    }
    res.writeHead(500);
    res.end();
  });

  try {
    const { updater } = makeUpdater(baseUrl, updateDir);
    const result = await updater.check();
    assert.equal(result.phase, 'error');
    assert.match(result.error, /不可信|可信域名/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(updateDir, { recursive: true, force: true });
  }
});
