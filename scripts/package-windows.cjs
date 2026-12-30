'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash, createPrivateKey, createPublicKey, sign, verify } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const JSZip = require('jszip');
const { candidateMetadata } = require('./build-windows.cjs');

const maxPackageBytes = 1024 ** 3;
const sha256 = data => createHash('sha256').update(data).digest('hex');

function readCandidate(directory, commit, digest) {
  const runtime = path.join(directory, 'inventory');
  const file = path.join(directory, 'candidate.json');
  if (!fs.lstatSync(directory).isDirectory() || !fs.lstatSync(runtime).isDirectory() ||
      !fs.lstatSync(file).isFile() || fs.readdirSync(directory).length !== 2) {
    throw new Error('候选目录须仅含普通文件 candidate.json 和运行目录 inventory');
  }
  const bytes = fs.readFileSync(file);
  if (!/^[a-f0-9]{40}$/.test(commit) || sha256(bytes) !== digest) {
    throw new Error('候选清单摘要或提交号无效');
  }
  const metadata = candidateMetadata(runtime, commit);
  if (!isDeepStrictEqual(JSON.parse(bytes), metadata)) {
    throw new Error('候选包与指定提交、文件清单或数据库版本不符');
  }
  return metadata;
}

function signRelease(bytes, environment) {
  const encoded = environment.SUGRID_INVENTORY_SIGNING_KEY_PKCS8_B64;
  const pinned = environment.SUGRID_INVENTORY_VERIFY_KEY_HEX;
  if (!encoded || !/^[a-f0-9]{64}$/.test(pinned)) throw new Error('缺少发布签名配置');
  const key = createPrivateKey({ key: Buffer.from(encoded, 'base64'), type: 'pkcs8', format: 'der' });
  const publicKey = createPublicKey(key);
  const raw = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32);
  if (key.asymmetricKeyType !== 'ed25519' || raw.toString('hex') !== pinned) {
    throw new Error('发布密钥与管理器验签公钥不匹配');
  }
  const signature = sign(null, bytes, key);
  if (!verify(null, bytes, publicKey, signature)) throw new Error('清单签名自检失败');
  return signature.toString('base64');
}

async function packageWindows({ directory, commit, digest, version, output }, environment) {
  const relative = path.relative(directory, output);
  if (!path.isAbsolute(relative) && !relative.startsWith('..' + path.sep)) {
    throw new Error('输出文件须放在候选目录之外');
  }
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version) ||
      version.split('.').some(part => !Number.isSafeInteger(Number(part)))) {
    throw new Error('正式版本号须为 X.Y.Z');
  }
  const metadata = readCandidate(directory, commit, digest);
  const manifest = Buffer.from(JSON.stringify({ ...metadata, version }));
  const payloadSize = metadata.files.reduce((size, file) => size + file.size, 0);
  if (metadata.files.length > 50000 || manifest.length > 1024 ** 2 || payloadSize > maxPackageBytes) {
    throw new Error('候选包超出更新器容量限制');
  }
  const zip = new JSZip();
  const options = { createFolders: false, date: new Date('2000-01-01T00:00:00Z') };
  zip.file('manifest.json', manifest, options);
  zip.file('manifest.sig', signRelease(manifest, environment), options);
  for (const file of metadata.files) {
    // Recheck the exact bytes archived, including files changed since the first pass.
    const bytes = fs.readFileSync(path.join(directory, file.path));
    if (sha256(bytes) !== file.sha256) throw new Error('签包期间文件发生变化 ' + file.path);
    zip.file(file.path, bytes, options);
  }
  const packed = await zip.generateAsync({ type: 'nodebuffer', compression: 'STORE', platform: 'DOS' });
  if (packed.length > maxPackageBytes) throw new Error('签名包超出更新器容量限制');
  const staging = fs.mkdtempSync(path.join(path.dirname(output), '.sugrid-pack-'));
  const temporary = path.join(staging, 'package.zip');
  try {
    fs.writeFileSync(temporary, packed, { flag: 'wx', flush: true });
    fs.linkSync(temporary, output);
  } finally {
    fs.rmSync(temporary, { force: true });
    fs.rmdirSync(staging);
  }
  return { version, commit, files: metadata.files.length, sha256: sha256(packed), output };
}

if (require.main === module) {
  const [directory, commit, digest, version, output] = process.argv.slice(2);
  if (process.argv.length !== 7 || !output.endsWith('.zip')) {
    console.error('用法 npm run package:windows -- <候选目录> <提交SHA> <候选清单SHA256> <版本> <输出.zip>');
    process.exitCode = 1;
  } else {
    packageWindows({ directory, commit, digest, version, output }, process.env)
      .then(result => console.log(JSON.stringify(result)))
      .catch(error => {
        console.error('签包失败', error.message);
        process.exitCode = 1;
      });
  }
}

module.exports = { packageWindows };
