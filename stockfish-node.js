// Runs the app's lite Stockfish under Node, behind the small Worker interface EngineService uses.
// In Node the loader is a command line engine: UCI on standard input and output. Never served.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { EngineService } from './js/engine.js';

export function createNodeEngine() {
  const children = new Set();

  function workerFactory(url) {
    const loader = fileURLToPath(url.split('#')[0]); // the .wasm sits next to it under the same name
    const child = spawn(process.execPath, [loader], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    children.add(child);
    let terminated = false;
    const worker = {
      onmessage: null,
      onerror: null,
      postMessage(line) {
        child.stdin.write(`${line}\n`);
      },
      terminate() {
        terminated = true;
        child.kill();
      },
    };
    child.stdin.on('error', () => {});
    createInterface({ input: child.stdout }).on('line', (data) => {
      if (!terminated) worker.onmessage?.({ data });
    });
    child.on('error', (error) => worker.onerror?.({ message: error.message }));
    child.on('exit', (code) => {
      children.delete(child);
      if (!terminated) worker.onerror?.({ message: `engine process exited with code ${code}` });
    });
    return worker;
  }

  const engine = new EngineService({ workerFactory, caches: null });
  return {
    analyse: (fen, options) => engine.analyse(fen, options),
    close() {
      engine.destroy();
      for (const child of children) child.kill();
    },
  };
}
