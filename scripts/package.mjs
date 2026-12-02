// Builds both versions, then zips dist/extension to release/orchestab-extension-<version>.zip (manifest.json at the
// zip's root) and puts the same zip beside the web version so its install banner can offer it.
import { ZipArchive } from 'archiver';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import path from 'node:path';

const { version } = JSON.parse(await readFile('package.json', 'utf8'));

function npmRun(script) {
  const result = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', script], { stdio: 'inherit', shell: process.platform === 'win32' });
  if (result.status !== 0) throw new Error(`npm run ${script} failed`);
}

npmRun('build:web');
npmRun('build:ext');

const { version: manifestVersion } = JSON.parse(await readFile('dist/extension/manifest.json', 'utf8'));
if (manifestVersion !== version) throw new Error(`manifest version ${manifestVersion} differs from package version ${version}`);

await mkdir('release', { recursive: true });
const zipPath = path.join('release', `orchestab-extension-${version}.zip`);
await new Promise((resolve, reject) => {
  const output = createWriteStream(zipPath);
  const zip = new ZipArchive({ zlib: { level: 9 } });
  output.on('close', resolve);
  zip.on('error', reject);
  zip.pipe(output);
  zip.directory('dist/extension', false);
  void zip.finalize();
});
await copyFile(zipPath, 'dist/web/orchestab-extension.zip');
console.log(`Packaged ${zipPath}`);
