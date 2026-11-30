import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, promises as fs } from 'node:fs';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  DEFAULT_ASSET_HOSTS,
  RELEASES_API_URL,
  RELEASES_MANIFEST_URL,
  buildManifestInfo,
  buildReleaseInfo,
  extractSha256Digest,
  isAllowedDownloadUrl,
  sanitizeInstallerName
} from './update-core.js';

const USER_AGENT = 'Cig-Time-Updater';
const PROGRESS_INTERVAL_MS = 120;

function updaterError(message, code = 'UPDATE_FAILED') {
  const error = new Error(message);
  error.code = code;
  error.userMessage = message;
  return error;
}

function toUserMessage(error) {
  if (error?.userMessage) return error.userMessage;
  if (error?.code === 'ENOSPC') return '磁盘空间不足，无法下载更新。';
  if (error?.code === 'EACCES' || error?.code === 'EPERM') {
    return '没有权限写入更新目录。';
  }
  if (error?.name === 'AbortError') return '网络请求超时，请稍后重试。';
  return '更新失败，请检查网络后重试。';
}

async function assertWindowsExecutable(file) {
  const handle = await fs.open(file, 'r');
  try {
    const header = Buffer.alloc(2);
    const { bytesRead } = await handle.read(header, 0, 2, 0);
    if (bytesRead !== 2 || header.toString('latin1') !== 'MZ') {
      throw updaterError('下载到的文件不是有效的 Windows 安装包。', 'BAD_HEADER');
    }
  } finally {
    await handle.close();
  }
}

async function hashFile(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) {
    hash.update(chunk);
  }
  return hash.digest('hex');
}

function contentLength(response) {
  const raw = response.headers?.get?.('content-length');
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function createUpdater({
  currentVersion,
  updateDir,
  fetchImpl = globalThis.fetch,
  apiUrl = RELEASES_API_URL,
  manifestUrl = RELEASES_MANIFEST_URL,
  allowedAssetHosts = DEFAULT_ASSET_HOSTS,
  allowHttp = false,
  onStatus = () => {},
  onReady = () => {},
  logger = console,
  checkTimeoutMs = 15_000,
  downloadTimeoutMs = 15 * 60_000
}) {
  if (typeof currentVersion !== 'string' || !updateDir) {
    throw new Error('createUpdater requires currentVersion and updateDir');
  }
  if (typeof fetchImpl !== 'function') {
    throw new Error('createUpdater requires a fetch implementation');
  }

  const state = {
    phase: 'idle',
    currentVersion,
    latestVersion: null,
    releaseUrl: null,
    progress: 0,
    error: null,
    checkedAt: null,
    trigger: null,
    hasUpdate: false
  };

  let installerPath = null;
  let checkPromise = null;

  function status() {
    return {
      phase: state.phase,
      currentVersion: state.currentVersion,
      latestVersion: state.latestVersion,
      releaseUrl: state.releaseUrl,
      progress: state.progress,
      error: state.error,
      checkedAt: state.checkedAt,
      trigger: state.trigger,
      hasUpdate: state.hasUpdate,
      ready: state.phase === 'ready' && Boolean(installerPath)
    };
  }

  function emit(patch) {
    Object.assign(state, patch);
    try {
      onStatus(status());
    } catch (error) {
      logger.error?.('[updater] status callback failed:', error);
    }
  }

  function notifyReady(reused) {
    try {
      onReady(status(), { reused });
    } catch (error) {
      logger.error?.('[updater] ready callback failed:', error);
    }
  }

  async function fetchWithTimeout(url, init, timeoutMs, networkMessage, timeoutMessage) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetchImpl(url, {
        ...init,
        redirect: 'follow',
        signal: controller.signal
      });
    } catch (error) {
      if (error?.userMessage) throw error;
      if (controller.signal.aborted) {
        throw updaterError(timeoutMessage, 'TIMEOUT');
      }
      throw updaterError(networkMessage, 'NETWORK');
    } finally {
      clearTimeout(timer);
    }
  }

  async function fileAlreadyValid(file, asset) {
    try {
      const stat = await fs.stat(file);
      if (!stat.isFile() || stat.size < 2) return false;
      if (Number.isFinite(asset.size) && asset.size > 0 && stat.size !== asset.size) {
        return false;
      }
      await assertWindowsExecutable(file);
      const expected = extractSha256Digest(asset);
      if (expected && (await hashFile(file)) !== expected) return false;
      return true;
    } catch {
      return false;
    }
  }

  async function cleanupDownloadDir(keepFile) {
    try {
      const names = await fs.readdir(updateDir);
      await Promise.all(
        names.map(async (name) => {
          const target = path.join(updateDir, name);
          if (target === keepFile) return;
          if (!/\.exe(\.part-|$)/i.test(name)) return;
          await fs.rm(target, { force: true }).catch(() => {});
        })
      );
    } catch {
      // Best effort only.
    }
  }

  async function downloadRelease(info) {
    const asset = info.asset;
    const url = asset?.browser_download_url;
    if (!isAllowedDownloadUrl(url, { hosts: allowedAssetHosts, allowHttp })) {
      throw updaterError(
        '更新地址不在 GitHub 可信域名内，已拒绝下载。',
        'BAD_ASSET_URL'
      );
    }

    const fileName = sanitizeInstallerName(asset.name, info.version);
    const finalPath = path.join(updateDir, fileName);
    await fs.mkdir(updateDir, { recursive: true });

    emit({ phase: 'downloading', progress: 0, error: null });
    if (await fileAlreadyValid(finalPath, asset)) {
      installerPath = finalPath;
      emit({ phase: 'ready', progress: 100, error: null });
      notifyReady(true);
      return status();
    }

    const response = await fetchWithTimeout(
      url,
      {
        headers: {
          Accept: 'application/octet-stream',
          'User-Agent': USER_AGENT
        }
      },
      downloadTimeoutMs,
      '下载更新失败，请检查网络。',
      '下载更新超时，请稍后重试。'
    );

    if (response.status === 404) {
      throw updaterError('安装包下载地址已失效，请稍后重试。', 'DOWNLOAD_404');
    }
    if (response.status === 403) {
      throw updaterError('GitHub 拒绝下载安装包，请稍后再试。', 'DOWNLOAD_403');
    }
    if (!response.ok) {
      throw updaterError(
        `下载安装包失败（GitHub 返回 ${response.status}）。`,
        'DOWNLOAD_HTTP'
      );
    }
    if (
      !isAllowedDownloadUrl(response.url || url, {
        hosts: allowedAssetHosts,
        allowHttp
      })
    ) {
      throw updaterError('安装包被重定向到不可信地址，已停止下载。', 'BAD_ASSET_URL');
    }

    const totalBytes =
      (Number.isFinite(asset.size) && asset.size > 0 ? asset.size : null) ??
      contentLength(response);
    if (!response.body) {
      throw updaterError('安装包响应为空，请稍后重试。', 'EMPTY_BODY');
    }

    const tempPath = `${finalPath}.part-${process.pid}`;
    const hash = createHash('sha256');
    let bytes = 0;
    let lastProgressAt = 0;

    try {
      const meter = new Transform({
        transform(chunk, _encoding, callback) {
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          bytes += buffer.length;
          hash.update(buffer);

          const now = Date.now();
          if (now - lastProgressAt >= PROGRESS_INTERVAL_MS) {
            lastProgressAt = now;
            const progress = totalBytes
              ? Math.min(99, Math.floor((bytes / totalBytes) * 100))
              : 0;
            emit({ phase: 'downloading', progress });
          }
          callback(null, buffer);
        }
      });

      const source =
        typeof response.body.getReader === 'function'
          ? Readable.fromWeb(response.body)
          : Readable.from(response.body);
      await pipeline(source, meter, createWriteStream(tempPath));

      if (totalBytes && bytes !== totalBytes) {
        throw updaterError(
          '安装包大小与发布信息不一致，已停止安装。',
          'BAD_SIZE'
        );
      }

      const expected = extractSha256Digest(asset);
      if (expected && hash.digest('hex') !== expected) {
        throw updaterError(
          '安装包校验失败，请稍后重新下载。',
          'BAD_DIGEST'
        );
      }

      await assertWindowsExecutable(tempPath);
      await fs.rm(finalPath, { force: true }).catch(() => {});
      await fs.rename(tempPath, finalPath);
      installerPath = finalPath;
      await cleanupDownloadDir(finalPath);
      emit({ phase: 'ready', progress: 100, error: null });
      notifyReady(false);
      return status();
    } catch (error) {
      await fs.rm(tempPath, { force: true }).catch(() => {});
      throw error;
    }
  }

  async function tryManifestCheck() {
    if (!manifestUrl) return { status: 'missing' };

    let url = manifestUrl;
    try {
      const parsed = new URL(manifestUrl);
      parsed.searchParams.set('ts', String(Date.now()));
      url = parsed.toString();
    } catch {
      return {
        status: 'error',
        error: updaterError('更新清单地址无效。', 'BAD_MANIFEST_URL')
      };
    }

    let response;
    try {
      response = await fetchWithTimeout(
        url,
        {
          headers: {
            Accept: 'application/json',
            'Cache-Control': 'no-cache',
            'User-Agent': USER_AGENT
          }
        },
        checkTimeoutMs,
        '无法连接 GitHub，请检查网络。',
        '检查更新超时，请稍后再试。'
      );
    } catch (error) {
      return { status: 'error', error };
    }

    if (response.status === 404) return { status: 'missing' };
    if (!response.ok) {
      return {
        status: 'error',
        error: updaterError(
          `更新清单请求失败（GitHub 返回 ${response.status}）。`,
          'MANIFEST_HTTP'
        )
      };
    }

    let manifest;
    try {
      manifest = await response.json();
    } catch {
      return {
        status: 'error',
        error: updaterError('更新清单无法解析。', 'BAD_MANIFEST_JSON')
      };
    }

    const info = buildManifestInfo(manifest, currentVersion);
    if (!info.ok) {
      return {
        status: 'error',
        error: updaterError('更新清单格式不正确。', 'BAD_MANIFEST')
      };
    }

    return { status: 'ok', info, checkedAt: Date.now() };
  }

  async function fetchApiInfo() {
    const response = await fetchWithTimeout(
      apiUrl,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': USER_AGENT
        }
      },
      checkTimeoutMs,
      '无法连接 GitHub，请检查网络。',
      '检查更新超时，请稍后再试。'
    );

    const checkedAt = Date.now();
    if (response.status === 404) return { none: true, checkedAt };
    if (response.status === 403) {
      throw updaterError(
        'GitHub 请求受限或过于频繁，请稍后再试。',
        'CHECK_403'
      );
    }
    if (response.status >= 500) {
      throw updaterError('GitHub 暂时不可用，请稍后再试。', 'CHECK_5XX');
    }
    if (!response.ok) {
      throw updaterError(
        `检查更新失败（GitHub 返回 ${response.status}）。`,
        'CHECK_HTTP'
      );
    }

    let release;
    try {
      release = await response.json();
    } catch {
      throw updaterError('GitHub 返回的更新信息无法解析。', 'BAD_JSON');
    }

    const info = buildReleaseInfo(release, currentVersion);
    if (!info.ok) {
      throw updaterError(
        info.error === 'invalid-version'
          ? '无法识别最新发布版本号。'
          : 'GitHub 更新信息不完整。',
        'BAD_RELEASE'
      );
    }

    return { none: false, info, checkedAt };
  }

  async function applyInfo(info, checkedAt) {
    emit({
      phase: info.hasUpdate ? 'available' : 'up-to-date',
      latestVersion: info.version,
      releaseUrl: info.releaseUrl,
      checkedAt,
      hasUpdate: info.hasUpdate,
      progress: 0,
      error: null
    });

    if (!info.hasUpdate) return status();
    if (!info.asset) {
      emit({
        phase: 'no-asset',
        error: '最新版本没有提供 Windows 安装包。'
      });
      return status();
    }

    return await downloadRelease(info);
  }

  async function runCheck(trigger) {
    installerPath = null;
    emit({
      phase: 'checking',
      trigger,
      latestVersion: null,
      releaseUrl: null,
      progress: 0,
      error: null,
      checkedAt: null,
      hasUpdate: false
    });

    try {
      // The manifest is a normal release asset, so it is not subject to the
      // unauthenticated GitHub API quota shared by proxy/VPN exit IPs.
      const manifest = await tryManifestCheck();
      if (manifest.status === 'ok') {
        return await applyInfo(manifest.info, manifest.checkedAt);
      }
      if (manifest.status === 'error') {
        logger.warn?.(
          '[updater] manifest unavailable, falling back to API:',
          manifest.error?.message ?? manifest.error
        );
      }

      const api = await fetchApiInfo();
      if (api.none) {
        emit({ phase: 'none', checkedAt: api.checkedAt });
        return status();
      }
      return await applyInfo(api.info, api.checkedAt);
    } catch (error) {
      logger.warn?.('[updater] check failed:', error?.message ?? error);
      emit({
        phase: 'error',
        progress: 0,
        error: toUserMessage(error),
        checkedAt: state.checkedAt ?? Date.now()
      });
      return status();
    }
  }

  function check({ trigger = 'manual' } = {}) {
    if (checkPromise) return checkPromise;
    if (installerPath && state.phase === 'ready') {
      return Promise.resolve(status());
    }

    const safeTrigger = trigger === 'startup' ? 'startup' : 'manual';
    checkPromise = runCheck(safeTrigger).finally(() => {
      checkPromise = null;
    });
    return checkPromise;
  }

  async function getReadyInstaller() {
    if (!installerPath || state.phase !== 'ready') return null;
    try {
      await fs.access(installerPath);
      return installerPath;
    } catch {
      installerPath = null;
      emit({
        phase: 'error',
        progress: 0,
        error: '已下载的安装包不存在，请重新检查更新。'
      });
      return null;
    }
  }

  // Remove leftovers from a previous interrupted download. This runs in the
  // background and never blocks startup.
  void fs
    .mkdir(updateDir, { recursive: true })
    .then(async () => {
      const names = await fs.readdir(updateDir);
      await Promise.all(
        names
          .filter((name) => name.includes('.part-'))
          .map((name) =>
            fs.rm(path.join(updateDir, name), { force: true }).catch(() => {})
          )
      );
    })
    .catch(() => {});

  return {
    check,
    getStatus: status,
    getReadyInstaller
  };
}
