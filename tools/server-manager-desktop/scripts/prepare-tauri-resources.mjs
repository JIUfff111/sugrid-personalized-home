import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function prepareTauriResourceDirectories(root = projectRoot) {
  for (const name of ['service-host', 'updater']) {
    await mkdir(path.join(root, 'src-tauri', 'resources', name), { recursive: true });
  }
}

export function checkReleaseEnvironment(env) {
  if (env.SUGRID_UPDATER_QA_ROOT !== undefined) {
    throw new Error('请在独立的正式构建环境中生成管理器安装包。');
  }
  if (!/^[0-9a-f]{64}$/.test(env.SUGRID_INVENTORY_VERIFY_KEY_HEX ?? '')) {
    throw new Error('请先配置库存发布验签公钥 SUGRID_INVENTORY_VERIFY_KEY_HEX。');
  }
}

export async function stageServiceBinary(kind, root = projectRoot, env = process.env) {
  checkReleaseEnvironment(env);
  const binary = kind === 'service-host' ? 'sugrid-inventory-service.exe' : 'sugrid-inventory-updater.exe';
  const target = path.resolve(root, env.CARGO_TARGET_DIR || 'src-tauri/target');
  const source = path.join(target, 'release', binary);
  const destination = path.join(root, 'src-tauri', 'resources', kind);
  await mkdir(destination, { recursive: true });
  await copyFile(source, path.join(destination, binary));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--release')) checkReleaseEnvironment(process.env);
  await prepareTauriResourceDirectories();
}
