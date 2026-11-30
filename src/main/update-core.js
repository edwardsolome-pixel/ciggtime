const VERSION_RE =
  /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const SHA256_RE = /^sha256:([a-f0-9]{64})$/i;

export const GITHUB_OWNER = 'edwardsolome-pixel';
export const GITHUB_REPO = 'ciggtime';
export const RELEASES_API_URL = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;
export const RELEASES_MANIFEST_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest/download/update.json`;
export const MANIFEST_SCHEMA_VERSION = 1;
export const DEFAULT_ASSET_HOSTS = Object.freeze([
  'github.com',
  '.githubusercontent.com'
]);
const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

export function parseVersion(value) {
  if (typeof value !== 'string') return null;
  const match = VERSION_RE.exec(value.trim());
  if (!match) return null;

  const core = [
    match[1],
    match[2] ?? '0',
    match[3] ?? '0',
    match[4] ?? '0'
  ].map((part) => Number(part));
  if (core.some((part) => !Number.isSafeInteger(part))) return null;

  const prerelease = match[5] ? match[5].split('.') : [];
  if (match[5] && prerelease.some((part) => part.length === 0)) return null;

  return { core, prerelease };
}

function comparePrerelease(left, right) {
  if (left.length === 0 && right.length === 0) return 0;
  if (left.length === 0) return 1;
  if (right.length === 0) return -1;

  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    if (index >= left.length) return -1;
    if (index >= right.length) return 1;
    if (left[index] === right[index]) continue;

    const leftNumeric = /^\d+$/.test(left[index]);
    const rightNumeric = /^\d+$/.test(right[index]);
    if (leftNumeric && rightNumeric) {
      return Number(left[index]) < Number(right[index]) ? -1 : 1;
    }
    if (leftNumeric) return -1;
    if (rightNumeric) return 1;
    return left[index] < right[index] ? -1 : 1;
  }
  return 0;
}

/**
 * Semver-style comparison. Returns -1/0/1, or null when either value is not
 * a version this app understands.
 */
export function compareVersions(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (!a || !b) return null;

  for (let index = 0; index < 4; index += 1) {
    if (a.core[index] === b.core[index]) continue;
    return a.core[index] < b.core[index] ? -1 : 1;
  }
  return comparePrerelease(a.prerelease, b.prerelease);
}

function isUploadedExe(asset) {
  if (!asset || typeof asset !== 'object') return false;
  if (typeof asset.name !== 'string' || !/\.exe$/i.test(asset.name)) {
    return false;
  }
  if (typeof asset.browser_download_url !== 'string') return false;
  if (asset.state !== undefined && asset.state !== 'uploaded') return false;
  if (Number.isFinite(asset.size) && asset.size <= 0) return false;
  return true;
}

/**
 * Picks the Setup executable from a GitHub release. If multiple exe assets are
 * present, prefer names containing "setup" and then the largest file.
 */
export function selectInstallerAsset(assets) {
  if (!Array.isArray(assets)) return null;
  const files = assets.filter(isUploadedExe);
  if (files.length === 0) return null;

  const setupFiles = files.filter((asset) => /setup/i.test(asset.name));
  const pool = setupFiles.length > 0 ? setupFiles : files;
  return pool.reduce((best, asset) => {
    const bestSize = Number.isFinite(best?.size) ? best.size : 0;
    const assetSize = Number.isFinite(asset?.size) ? asset.size : 0;
    return assetSize > bestSize ? asset : best;
  }, pool[0]);
}

function hostAllowed(hostname, hosts) {
  return hosts.some((entry) => {
    const expected = String(entry ?? '').toLowerCase();
    if (!expected) return false;
    return expected.startsWith('.')
      ? hostname.endsWith(expected)
      : hostname === expected;
  });
}

/**
 * Only GitHub HTTPS download URLs (or an explicitly allowed test host) are
 * accepted. This prevents a release payload from pointing the updater at an
 * arbitrary server.
 */
export function isAllowedDownloadUrl(
  raw,
  { hosts = DEFAULT_ASSET_HOSTS, allowHttp = false } = {}
) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 4096) {
    return false;
  }

  let url;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }

  if (url.protocol !== 'https:' && !(allowHttp && url.protocol === 'http:')) {
    return false;
  }
  if (url.username || url.password) return false;
  if (url.port && url.protocol === 'https:' && url.port !== '443') return false;

  return hostAllowed(url.hostname.toLowerCase(), hosts);
}

export function sanitizeInstallerName(name, version) {
  const fallback = `Cig Time Setup ${String(version ?? 'update').replace(
    /[^0-9A-Za-z.-]/g,
    ''
  )}.exe`;
  let base = String(name ?? '')
    .replace(/[\\/]+/g, '/')
    .split('/')
    .pop()
    .replace(/[\u0000-\u001f<>:"|?*]/g, '_')
    .replace(/[. ]+$/g, '')
    .trim();

  if (!base || !/\.exe$/i.test(base)) base = fallback;
  if (base.length > 140) {
    base = `${base.slice(0, 135)}${/.exe$/i.test(base) ? '.exe' : ''}`;
  }
  return base;
}

export function extractSha256Digest(asset) {
  if (!asset || typeof asset.digest !== 'string') return null;
  const match = SHA256_RE.exec(asset.digest.trim());
  return match ? match[1].toLowerCase() : null;
}

/**
 * Validates the GitHub "latest release" JSON and decides whether it contains a
 * newer installable Windows build.
 */
/**
 * Validates the small update manifest published as a release asset. This path
 * deliberately avoids the GitHub REST API, whose unauthenticated quota is
 * shared by every user behind the same proxy/VPN exit IP.
 */
export function buildManifestInfo(manifest, currentVersion) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return { ok: false, error: 'invalid-manifest' };
  }
  if (manifest.schemaVersion !== MANIFEST_SCHEMA_VERSION) {
    return { ok: false, error: 'unsupported-manifest' };
  }

  const version =
    typeof manifest.version === 'string' ? manifest.version.trim() : '';
  const tag = typeof manifest.tag === 'string' ? manifest.tag.trim() : '';
  if (!parseVersion(version) || !parseVersion(tag)) {
    return { ok: false, error: 'invalid-version' };
  }
  if (compareVersions(tag, version) !== 0) {
    return { ok: false, error: 'tag-version-mismatch' };
  }
  if (!parseVersion(currentVersion)) {
    return { ok: false, error: 'invalid-current' };
  }

  const rawAsset = manifest.asset;
  if (!rawAsset || typeof rawAsset !== 'object' || Array.isArray(rawAsset)) {
    return { ok: false, error: 'invalid-asset' };
  }
  const name =
    typeof rawAsset.name === 'string' ? rawAsset.name.trim() : '';
  if (
    !name ||
    name.length > 140 ||
    /[\\/]/.test(name) ||
    !/\.exe$/i.test(name)
  ) {
    return { ok: false, error: 'invalid-asset-name' };
  }
  const url = typeof rawAsset.url === 'string' ? rawAsset.url.trim() : '';
  if (!url || url.length > 4096) {
    return { ok: false, error: 'invalid-asset-url' };
  }
  const size = Number(rawAsset.size);
  if (!Number.isFinite(size) || size <= 0) {
    return { ok: false, error: 'invalid-asset-size' };
  }
  const sha256 =
    typeof rawAsset.sha256 === 'string'
      ? rawAsset.sha256.trim().toLowerCase()
      : '';
  if (!SHA256_HEX_RE.test(sha256)) {
    return { ok: false, error: 'invalid-asset-digest' };
  }

  const releaseUrl =
    typeof manifest.releaseUrl === 'string' &&
    manifest.releaseUrl.startsWith('https://github.com/')
      ? manifest.releaseUrl
      : null;
  const comparison = compareVersions(version, currentVersion);
  if (comparison === null) {
    return { ok: false, error: 'invalid-version' };
  }

  return {
    ok: true,
    skipped: null,
    source: 'manifest',
    hasUpdate: comparison > 0,
    version,
    tag,
    releaseUrl,
    publishedAt: null,
    asset:
      comparison > 0
        ? {
            name,
            browser_download_url: url,
            size,
            state: 'uploaded',
            digest: `sha256:${sha256}`
          }
        : null
  };
}

export function buildReleaseInfo(release, currentVersion) {
  if (!release || typeof release !== 'object' || Array.isArray(release)) {
    return { ok: false, error: 'invalid-release' };
  }

  const tag = typeof release.tag_name === 'string' ? release.tag_name.trim() : '';
  const version = tag.replace(/^v/i, '');
  if (!parseVersion(version)) return { ok: false, error: 'invalid-version' };
  if (!parseVersion(currentVersion)) return { ok: false, error: 'invalid-current' };

  const releaseUrl =
    typeof release.html_url === 'string' &&
    release.html_url.startsWith('https://github.com/')
      ? release.html_url
      : null;
  const publishedAt =
    typeof release.published_at === 'string' ? release.published_at : null;

  if (release.draft || release.prerelease) {
    return {
      ok: true,
      skipped: release.draft ? 'draft' : 'prerelease',
      hasUpdate: false,
      version,
      tag,
      releaseUrl,
      publishedAt,
      asset: null
    };
  }

  const comparison = compareVersions(version, currentVersion);
  if (comparison === null) return { ok: false, error: 'invalid-version' };

  return {
    ok: true,
    skipped: null,
    hasUpdate: comparison > 0,
    version,
    tag,
    releaseUrl,
    publishedAt,
    asset: comparison > 0 ? selectInstallerAsset(release.assets) : null
  };
}
