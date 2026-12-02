// Split the 99 MB Stockfish network build into chunks the host accepts (<= 15 MB per binary file).
// Usage: node tools/split-engine.js
// Reads engine-src/ (never published), writes engine/full/ (published).
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const MAX_CHUNK = 14_000_000;
const NAME = 'stockfish-19-single';

const root = fileURLToPath(new URL('..', import.meta.url));
const source = join(root, 'engine-src');
const target = join(root, 'engine', 'full');
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

const wasm = readFileSync(join(source, `${NAME}.wasm`));
const count = Math.ceil(wasm.length / MAX_CHUNK);
const chunkSize = Math.ceil(wasm.length / count);

mkdirSync(target, { recursive: true });
for (const file of readdirSync(target)) {
  if (file.startsWith(`${NAME}.part-`)) rmSync(join(target, file));
}

const chunks = [];
for (let index = 0; index < count; index += 1) {
  const bytes = wasm.subarray(index * chunkSize, Math.min((index + 1) * chunkSize, wasm.length));
  const file = `${NAME}.part-${String(index).padStart(2, '0')}.wasm`;
  writeFileSync(join(target, file), bytes);
  chunks.push({ file, size: bytes.length, sha256: sha256(bytes) });
}
copyFileSync(join(source, `${NAME}.js`), join(target, `${NAME}.js`));

const manifest = { loader: `${NAME}.js`, wasm: `${NAME}.wasm`, size: wasm.length, sha256: sha256(wasm), chunks };
writeFileSync(join(target, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

// Verify what was written, not what we meant to write.
const rebuilt = Buffer.concat(chunks.map((chunk) => readFileSync(join(target, chunk.file))));
if (rebuilt.length !== wasm.length || sha256(rebuilt) !== manifest.sha256) {
  throw new Error('Verification failed: the chunks do not rebuild the original file');
}
console.log(`${chunks.length} chunks, ${chunks.map((c) => c.size).join(' + ')} = ${wasm.length} bytes`);
console.log(`sha256 ${manifest.sha256} verified, written to ${target}`);
