import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildManifestInfo,
  buildReleaseInfo,
  compareVersions,
  isAllowedDownloadUrl,
  parseVersion,
  sanitizeInstallerName,
  selectInstallerAsset
} from '../src/main/update-core.js';

test('updater: parses and compares versions', () => {
  assert.deepEqual(parseVersion('v1.2.3'), { core: [1, 2, 3, 0], prerelease: [] });
  assert.equal(compareVersions('0.3.1', '0.3.0'), 1);
  assert.equal(compareVersions('v0.3.0', '0.3.0'), 0);
  assert.equal(compareVersions('1.0.0', '0.9.9'), 1);
  assert.equal(compareVersions('1.0.0-beta.2', '1.0.0-beta.1'), 1);
  assert.equal(compareVersions('1.0.0', '1.0.0-rc.1'), 1);
  assert.equal(compareVersions('not-a-version', '1.0.0'), null);
});

test('updater: selects the Setup exe and ignores metadata assets', () => {
  const assets = [
    { name: 'latest.yml', browser_download_url: 'https://github.com/a', size: 10 },
    { name: 'Cig Time Setup 0.3.1.exe.blockmap', browser_download_url: 'https://github.com/b', size: 20 },
    { name: 'Cig Time.exe', browser_download_url: 'https://github.com/c', size: 900 },
    { name: 'Cig Time Setup 0.3.1.exe', browser_download_url: 'https://github.com/d', size: 800, state: 'uploaded' }
  ];
  assert.equal(selectInstallerAsset(assets).name, 'Cig Time Setup 0.3.1.exe');
  assert.equal(selectInstallerAsset([]), null);
});

test('updater: only allows GitHub HTTPS download hosts', () => {
  assert.equal(
    isAllowedDownloadUrl('https://github.com/edwardsolome-pixel/ciggtime/releases/download/v1/x.exe'),
    true
  );
  assert.equal(
    isAllowedDownloadUrl('https://release-assets.githubusercontent.com/file'),
    true
  );
  assert.equal(isAllowedDownloadUrl('http://github.com/x.exe'), false);
  assert.equal(isAllowedDownloadUrl('https://evil.example/x.exe'), false);
  assert.equal(isAllowedDownloadUrl('https://github.com@evil.example/x.exe'), false);
  assert.equal(
    isAllowedDownloadUrl('http://127.0.0.1:4321/x.exe', {
      hosts: ['127.0.0.1'],
      allowHttp: true
    }),
    true
  );
});

test('updater: sanitizes installer asset names', () => {
  assert.equal(sanitizeInstallerName('../../Cig Time Setup 0.3.1.exe', '0.3.1'), 'Cig Time Setup 0.3.1.exe');
  assert.equal(sanitizeInstallerName('bad:name?.exe', '0.3.1'), 'bad_name_.exe');
  assert.equal(sanitizeInstallerName('update.zip', '0.3.1'), 'Cig Time Setup 0.3.1.exe');
});

test('updater: validates the API-free release manifest', () => {
  const manifest = {
    schemaVersion: 1,
    version: '0.3.3',
    tag: 'v0.3.3',
    releaseUrl: 'https://github.com/edwardsolome-pixel/ciggtime/releases/tag/v0.3.3',
    asset: {
      name: 'CigTimeSetup-0.3.3.exe',
      url: 'https://github.com/edwardsolome-pixel/ciggtime/releases/download/v0.3.3/CigTimeSetup-0.3.3.exe',
      size: 12345,
      sha256: 'a'.repeat(64)
    }
  };

  const newer = buildManifestInfo(manifest, '0.3.2');
  assert.equal(newer.ok, true);
  assert.equal(newer.hasUpdate, true);
  assert.equal(newer.source, 'manifest');
  assert.equal(newer.asset.name, 'CigTimeSetup-0.3.3.exe');
  assert.equal(newer.asset.digest, `sha256:${'a'.repeat(64)}`);

  assert.equal(buildManifestInfo(manifest, '0.3.3').hasUpdate, false);
  assert.equal(
    buildManifestInfo({ ...manifest, tag: 'v0.3.4' }, '0.3.2').ok,
    false
  );
  assert.equal(
    buildManifestInfo(
      {
        ...manifest,
        asset: { ...manifest.asset, name: '../evil.exe' }
      },
      '0.3.2'
    ).ok,
    false
  );
  assert.equal(
    buildManifestInfo(
      {
        ...manifest,
        asset: { ...manifest.asset, sha256: 'bad' }
      },
      '0.3.2'
    ).ok,
    false
  );
});

test('updater: builds release info only when a newer version exists', () => {
  const release = {
    tag_name: 'v0.3.1',
    html_url: 'https://github.com/edwardsolome-pixel/ciggtime/releases/tag/v0.3.1',
    published_at: '2026-11-30T10:00:00Z',
    assets: [
      {
        name: 'Cig Time Setup 0.3.1.exe',
        browser_download_url: 'https://github.com/x/download/x.exe',
        size: 100
      }
    ]
  };

  const newer = buildReleaseInfo(release, '0.3.0');
  assert.equal(newer.ok, true);
  assert.equal(newer.hasUpdate, true);
  assert.equal(newer.version, '0.3.1');
  assert.ok(newer.asset);

  const same = buildReleaseInfo(release, '0.3.1');
  assert.equal(same.hasUpdate, false);
  assert.equal(same.asset, null);

  const bad = buildReleaseInfo({ ...release, tag_name: 'nightly' }, '0.3.0');
  assert.deepEqual(bad, { ok: false, error: 'invalid-version' });
});
