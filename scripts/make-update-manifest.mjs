import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';

const packageJson = JSON.parse(
  await fs.readFile(path.join(process.cwd(), 'package.json'), 'utf8')
);
const version = packageJson.version;
const tag = process.env.GITHUB_REF_NAME || `v${version}`;
const repository =
  process.env.GITHUB_REPOSITORY ||
  'edwardsolome-pixel/ciggtime';

if (tag.replace(/^v/i, '') !== version) {
  throw new Error(
    `Release tag ${tag} does not match package version ${version}`
  );
}

const assetName = `CigTimeSetup-${version}.exe`;
const assetPath = path.join(process.cwd(), 'dist', assetName);
const data = await fs.readFile(assetPath);
const sha256 = createHash('sha256').update(data).digest('hex');
const encodedTag = encodeURIComponent(tag);
const encodedAsset = encodeURIComponent(assetName);

const manifest = {
  schemaVersion: 1,
  version,
  tag,
  releaseUrl: `https://github.com/${repository}/releases/tag/${encodedTag}`,
  asset: {
    name: assetName,
    url: `https://github.com/${repository}/releases/download/${encodedTag}/${encodedAsset}`,
    size: data.length,
    sha256
  }
};

const outputPath = path.join(process.cwd(), 'dist', 'update.json');
await fs.writeFile(outputPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
console.log(`[manifest] ${outputPath} (${data.length} bytes, sha256 ${sha256})`);
