import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import JetavieDB from '../src/index.js';

const iterations = Number.parseInt(process.env.JETAVIE_BENCH_ITERATIONS ?? '1000', 10);
if (!Number.isSafeInteger(iterations) || iterations < 1 || iterations > 100_000) {
  throw new RangeError('JETAVIE_BENCH_ITERATIONS must be an integer between 1 and 100000.');
}

const directory = await mkdtemp(join(tmpdir(), 'jetavie-benchmark-'));
const adapters = ['memory', 'json', 'sqlite'];

try {
  for (const adapter of adapters) {
    const db = new JetavieDB({
      adapter,
      ...(adapter === 'memory' ? {} : { path: join(directory, `${adapter}.db`) })
    });
    await db.connect();
    try {
      const before = process.memoryUsage().rss;
      const writeStart = performance.now();
      for (let index = 0; index < iterations; index++) {
        await db.set(`bench:${index}`, { index, value: 'benchmark' });
      }
      const writeMs = performance.now() - writeStart;

      const readStart = performance.now();
      for (let index = 0; index < iterations; index++) {
        await db.get(`bench:${index}`);
      }
      const readMs = performance.now() - readStart;
      const after = process.memoryUsage().rss;

      console.log(JSON.stringify({
        adapter,
        iterations,
        writeOpsPerSecond: Math.round(iterations / (writeMs / 1000)),
        readOpsPerSecond: Math.round(iterations / (readMs / 1000)),
        rssDeltaMiB: Number(((after - before) / 1024 / 1024).toFixed(2))
      }));
    } finally {
      await db.close();
    }
  }
} finally {
  await rm(directory, { recursive: true, force: true });
}
