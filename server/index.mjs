import { createReadStream } from 'node:fs';
import { mkdir, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createCashbackService } from './cashback/service.mjs';
import { getMerchantSelection, listBranches, searchMerchants } from './merchants/catalog.mjs';

const defaultDatabase = fileURLToPath(new URL('../data/kartoteka.sqlite', import.meta.url));
const defaultWebRoot = fileURLToPath(new URL('../dist', import.meta.url));
const nativeOrigins = new Set(['https://localhost', 'capacitor://localhost']);
const mimeTypes = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.woff2': 'font/woff2', '.json': 'application/json; charset=utf-8',
};

function error(statusCode, message) {
  return Object.assign(new Error(message), { statusCode });
}

function reply(response, value, status = 200) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(value));
}

async function readJson(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) {
    throw error(415, 'Ожидается запрос в формате JSON');
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > 16_384) throw error(413, 'Слишком большой запрос');
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new TypeError();
    return body;
  } catch {
    throw error(400, 'Не удалось прочитать данные запроса');
  }
}

function purchaseDate(date) {
  const parsed = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : null;
  if (!parsed || Number.isNaN(parsed.getTime()) || !parsed.toISOString().startsWith(date)) {
    throw error(400, 'Укажите дату в формате ГГГГ-ММ-ДД');
  }
  return date;
}

function getSelection(cashback, { merchantId, branchId, date, cardId, amountMinor, purchaseId }) {
  purchaseDate(date);
  const selection = getMerchantSelection(merchantId, branchId ?? null);
  if (!selection) throw error(404, 'Магазин или точка не найдены');
  const { codes, hasBranches, ...merchant } = selection;
  if (codes.length === 1 || (codes.length > 1 && cashback.equivalentCodes({ date, codes, cardId, amountMinor, purchaseId }))) {
    return { status: 'resolved', merchant, codes };
  }
  const status = !merchant.branchId && hasBranches ? 'branch_required' : 'unknown';
  return { status, merchant, codes: [] };
}

function checkAmount(amountMinor) {
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
    throw error(400, 'Введите сумму покупки больше нуля');
  }
}

async function handleApi(request, url, cashback) {
  const { method } = request;
  const path = url.pathname;
  const query = url.searchParams.get('q') ?? '';

  if (method === 'GET') {
    if (path === '/api/merchants') return searchMerchants(query);
    const branches = /^\/api\/merchants\/([^/]+)\/branches$/.exec(path);
    if (branches) return listBranches(decodeURIComponent(branches[1]), query);
    if (path === '/api/cards') return cashback.listCards(purchaseDate(url.searchParams.get('date')));
    if (path === '/api/purchases') return cashback.listPurchases();
  }

  if (method === 'POST') {
    if (path === '/api/cards') return cashback.createCard(await readJson(request));
    if (path === '/api/offers') return cashback.createOffer(await readJson(request));
    if (path === '/api/resolve' || path === '/api/compare') {
      const { amountMinor, date, merchantId, branchId, cardId, purchaseId } = await readJson(request);
      if (path === '/api/compare') checkAmount(amountMinor);
      const { status, merchant, codes } = getSelection(cashback, {
        date, merchantId, branchId, amountMinor, purchaseId, cardId: path === '/api/resolve' ? cardId : undefined,
      });
      if (path === '/api/resolve' || status !== 'resolved') return { status, merchant };
      return { status, merchant, ...cashback.compare({ amountMinor, date, codes }) };
    }
  }

  const managed = /^\/api\/(cards|offers)\/([^/]+)$/.exec(path);
  if (managed && (method === 'PUT' || method === 'DELETE')) {
    const [, resource, encodedId] = managed;
    const id = decodeURIComponent(encodedId);
    if (method === 'DELETE') return resource === 'cards' ? cashback.deleteCard(id) : cashback.deleteOffer(id);
    const input = await readJson(request);
    return resource === 'cards' ? cashback.renameCard(id, input) : cashback.updateOffer(id, input);
  }

  const edit = method === 'PUT' && /^\/api\/purchases\/([^/]+)$/.exec(path);
  if ((method === 'POST' && path === '/api/purchases') || edit) {
    const { id, amountMinor, date, merchantId, branchId, cardId } = await readJson(request);
    checkAmount(amountMinor);
    const purchaseId = edit ? decodeURIComponent(edit[1]) : undefined;
    const { status, merchant, codes } = getSelection(cashback, { date, merchantId, branchId, cardId, amountMinor, purchaseId });
    if (status !== 'resolved') return { status, merchant };
    const merchantName = merchant.address ? `${merchant.name} · ${merchant.address}` : merchant.name;
    const purchase = cashback.savePurchase({
      id: purchaseId ?? id, amountMinor, date, cardId, codes, merchantId,
      branchId: merchant.branchId, merchantName, edit: Boolean(edit),
    });
    return { status, merchant, purchase };
  }

  throw error(404, 'Запрос не найден');
}

async function serveWeb(request, response, pathname, webRoot) {
  if (request.method !== 'GET' && request.method !== 'HEAD') throw error(404, 'Страница не найдена');
  const path = resolve(webRoot, `.${pathname === '/' ? '/index.html' : decodeURIComponent(pathname)}`);
  if (!path.startsWith(webRoot + sep)) throw error(404, 'Страница не найдена');
  const file = await stat(path, { throwIfNoEntry: false }).catch(() => undefined);
  if (!file?.isFile()) throw error(404, 'Файл не найден. Соберите интерфейс командой npm run build.');
  response.writeHead(200, {
    'Content-Type': mimeTypes[extname(path)] ?? 'application/octet-stream',
    'Content-Length': file.size,
    'X-Content-Type-Options': 'nosniff',
  });
  if (request.method === 'HEAD') {
    response.end();
    return;
  }
  createReadStream(path).on('error', () => response.destroy()).pipe(response);
}

export function createKartotekaServer({ database = defaultDatabase, webRoot = defaultWebRoot } = {}) {
  const cashback = createCashbackService(database);
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) {
        const origin = request.headers.origin;
        if (nativeOrigins.has(origin)) {
          response.setHeader('Access-Control-Allow-Origin', origin);
          response.setHeader('Vary', 'Origin');
          response.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
          response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        }
        if (request.method === 'OPTIONS') {
          response.writeHead(204).end();
          return;
        }
        reply(response, await handleApi(request, url, cashback));
      } else {
        await serveWeb(request, response, url.pathname, resolve(webRoot));
      }
    } catch (problem) {
      const status = problem instanceof URIError ? 400 : problem.statusCode ?? 500;
      if (status >= 500) console.error(problem);
      reply(response, { message: status >= 500 ? 'Сбой сервера. Повторите запрос.' : problem.message }, status);
    }
  });
  server.once('close', () => cashback.close());
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const database = process.env.KARTOTEKA_DB ?? defaultDatabase;
  if (database !== ':memory:') await mkdir(dirname(resolve(database)), { recursive: true });
  const port = Number(process.env.KARTOTEKA_PORT ?? 8787);
  const host = process.env.KARTOTEKA_HOST ?? '127.0.0.1';
  createKartotekaServer({ database }).listen(port, host, () => console.log(`Картотека: http://${host}:${port}`));
}
