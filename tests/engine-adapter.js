// Test support (not a test file): run the real stockfish.js loaders under Node behind the
// small Worker interface EngineService uses. In Node the loader acts as a command line engine:
// UCI on stdin/stdout, with the .wasm expected next to the .js under the same name.
import { spawn } from 'node:child_process';
import { resolveObjectURL } from 'node:buffer';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

export function createNodeEngines() {
  const children = new Set();
  const folders = new Set();
  const urls = [];

  function workerFactory(url) {
    urls.push(url);
    const [loader, hash] = url.split('#');
    const loaderPath = fileURLToPath(loader);
    const wasmUrl = decodeURIComponent(hash);
    // Resolve now: the service revokes the blob URL once the engine is ready.
    const blob = wasmUrl.startsWith('blob:') ? resolveObjectURL(wasmUrl) : null;
    const queue = [];
    let child = null;
    let terminated = false;
    const worker = {
      onmessage: null,
      onerror: null,
      postMessage(line) {
        if (child) child.stdin.write(`${line}\n`);
        else queue.push(line);
      },
      terminate() {
        terminated = true;
        child?.kill();
      },
    };

    (async () => {
      let script = loaderPath;
      if (blob) {
        const folder = await mkdtemp(join(tmpdir(), 'cc-engine-'));
        folders.add(folder);
        script = join(folder, basename(loaderPath));
        await copyFile(loaderPath, script);
        await writeFile(script.replace(/\.js$/, '.wasm'), new Uint8Array(await blob.arrayBuffer()));
      } else if (fileURLToPath(wasmUrl) !== loaderPath.replace(/\.js$/, '.wasm')) {
        throw new Error(`unexpected wasm location ${wasmUrl}`);
      }
      if (terminated) return;
      child = spawn(process.execPath, [script], { stdio: ['pipe', 'pipe', 'pipe'] });
      children.add(child);
      child.stdin.on('error', () => {});
      createInterface({ input: child.stdout }).on('line', (data) => {
        if (!terminated) worker.onmessage?.({ data });
      });
      child.on('exit', (code) => {
        children.delete(child);
        if (!terminated) worker.onerror?.({ message: `engine process exited with code ${code}` });
      });
      for (const line of queue.splice(0)) child.stdin.write(`${line}\n`);
    })().catch((error) => worker.onerror?.({ message: error.message }));

    return worker;
  }

  async function fetchFile(url) {
    try {
      return new Response(await readFile(fileURLToPath(url)));
    } catch {
      return new Response('not found', { status: 404 });
    }
  }

  async function cleanup() {
    const exits = [...children].map((child) => new Promise((resolve) => {
      child.once('exit', resolve);
      child.kill();
    }));
    await Promise.all(exits);
    for (const folder of folders) await rm(folder, { recursive: true, force: true }).catch(() => {});
  }

  return { workerFactory, fetch: fetchFile, cleanup, urls };
}
