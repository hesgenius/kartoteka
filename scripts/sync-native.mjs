import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build, loadEnv } from 'vite';

const platform = process.argv[2];
if (platform !== 'android' && platform !== 'ios') {
  throw new Error('Использование: npm run native:sync -- android|ios');
}

const environment = loadEnv('production', process.cwd(), 'VITE_');
const api = URL.parse(environment.VITE_API_BASE_URL ?? '');
if (api?.protocol !== 'https:' || !api.pathname.endsWith('/api') || api.search || api.hash) {
  throw new Error('Укажите HTTPS-адрес API с окончанием /api в VITE_API_BASE_URL');
}

await build();
const cli = JSON.parse(readFileSync('node_modules/@capacitor/cli/package.json', 'utf8'));
const bin = resolve('node_modules/@capacitor/cli', cli.bin.cap);
const result = spawnSync(process.execPath, [bin, 'sync', platform], { stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
