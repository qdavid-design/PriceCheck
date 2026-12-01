import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzePriceDrop, getVilniusToday } from './dropAnalyzer.js';
import { KAINOS_CATEGORIES, searchKainos } from './parsers/kainos.js';
import { parseKaina24PriceGraphJs, searchKaina24 } from './parsers/kaina24.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../public');
const PORT = Number(process.env.PORT || 3456);
const CACHE_TTL_MS = 5 * 60 * 1000;

const searchCache = new Map();

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function getCachedSearch(cacheKey) {
  const entry = searchCache.get(cacheKey);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
    searchCache.delete(cacheKey);
    return null;
  }
  return entry.data;
}

function setCachedSearch(cacheKey, data) {
  if (searchCache.size > 50) {
    const oldestKey = searchCache.keys().next().value;
    searchCache.delete(oldestKey);
  }
  searchCache.set(cacheKey, { timestamp: Date.now(), data });
}

function sortProducts(products, sortBy) {
  const copy = [...products];
  switch (sortBy) {
    case 'price_asc':
      return copy.sort((a, b) => (a.lowPrice ?? Infinity) - (b.lowPrice ?? Infinity));
    case 'drop_amount':
      return copy.sort(
        (a, b) =>
          (b.analysis?.dropAmount ?? 0) - (a.analysis?.dropAmount ?? 0) ||
          (a.lowPrice ?? Infinity) - (b.lowPrice ?? Infinity)
      );
    case 'recent_drop':
      return copy.sort((a, b) => {
        const da = a.analysis?.dropDate || '0000-00-00';
        const db = b.analysis?.dropDate || '0000-00-00';
        return db.localeCompare(da) || (b.analysis?.dropPercent ?? 0) - (a.analysis?.dropPercent ?? 0);
      });
    case 'atl_first':
      return copy.sort((a, b) => {
        const aAtl = a.analysis?.isAtAllTimeLow ? 1 : 0;
        const bAtl = b.analysis?.isAtAllTimeLow ? 1 : 0;
        return bAtl - aAtl || (a.lowPrice ?? Infinity) - (b.lowPrice ?? Infinity);
      });
    case 'drop_percent':
    default:
      return copy.sort(
        (a, b) =>
          (b.analysis?.dropPercent ?? 0) - (a.analysis?.dropPercent ?? 0) ||
          (a.lowPrice ?? Infinity) - (b.lowPrice ?? Infinity)
      );
  }
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 2 * 1024 * 1024) {
      throw new Error('Payload too large');
    }
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

async function handleApiSearch(reqUrl, res) {
  const query = (reqUrl.searchParams.get('q') || '').trim();
  const categoryId = (reqUrl.searchParams.get('category') || '').trim();
  const daysRaw = reqUrl.searchParams.get('days');
  const days = daysRaw === null || daysRaw === '' ? 7 : Number(daysRaw);
  const onlyDrops = reqUrl.searchParams.get('onlyDrops') !== 'false';
  const sortBy = reqUrl.searchParams.get('sort') || 'drop_percent';
  const sourceSort = reqUrl.searchParams.get('sourceSort') || 'default-desc';
  const pages = Math.min(3, Math.max(1, Number(reqUrl.searchParams.get('pages') || 1)));
  const priceFrom = reqUrl.searchParams.get('priceFrom');
  const priceTo = reqUrl.searchParams.get('priceTo');
  const sourcesParam = (reqUrl.searchParams.get('sources') || 'kainos,kaina24').split(',');
  const useKainos = sourcesParam.includes('kainos');
  const useKaina24 = sourcesParam.includes('kaina24');
  const refresh = reqUrl.searchParams.get('refresh') === 'true';

  const categoryObj = KAINOS_CATEGORIES.find((c) => c.id === categoryId);
  const categoryPath = categoryObj ? categoryObj.path : '';

  if (!query && !categoryPath) {
    return sendJson(res, 400, {
      error: 'Provide a search query (`q`) or select a category (`category`).',
    });
  }

  const cacheKey = JSON.stringify({
    query,
    categoryPath,
    sourceSort,
    pages,
    priceFrom,
    priceTo,
    useKainos,
    useKaina24,
  });

  let rawResult = refresh ? null : getCachedSearch(cacheKey);
  let fromCache = Boolean(rawResult);

  if (!rawResult) {
    const tasks = [];
    if (useKainos) {
      tasks.push(
        searchKainos({
          query,
          categoryPath,
          sort: sourceSort,
          pages,
          maxProducts: pages * 20,
          priceFrom,
          priceTo,
        }).catch((err) => ({
          source: 'kainos.lt',
          status: 'error',
          message: err.message,
          products: [],
        }))
      );
    }
    if (useKaina24) {
      tasks.push(
        searchKaina24({ query: query || categoryObj?.label || '', maxProducts: 10 }).catch((err) => ({
          source: 'kaina24.lt',
          status: 'error',
          message: err.message,
          products: [],
        }))
      );
    }

    const sourceResults = await Promise.all(tasks);
    rawResult = {
      sources: sourceResults.map(({ products, ...meta }) => ({
        ...meta,
        productCount: products.length,
      })),
      rawProducts: sourceResults.flatMap((s) => s.products),
    };
    setCachedSearch(cacheKey, rawResult);
  }

  const referenceDate = getVilniusToday();
  const analyzed = rawResult.rawProducts.map((product) => {
    const analysis = analyzePriceDrop(product.history, days, {
      referenceDate,
      liveLowestPrice: product.lowPrice,
    });
    return {
      ...product,
      lowPrice: analysis.currentPrice ?? product.lowPrice,
      analysis,
    };
  });

  const droppedCount = analyzed.filter((p) => p.analysis.dropped).length;
  const filtered = onlyDrops ? analyzed.filter((p) => p.analysis.dropped) : analyzed;
  const sorted = sortProducts(filtered, sortBy);

  return sendJson(res, 200, {
    query,
    category: categoryObj || null,
    days: Number.isFinite(days) && days > 0 ? Math.floor(days) : 0,
    onlyDrops,
    sortBy,
    referenceDate,
    fromCache,
    totalScanned: analyzed.length,
    totalDropped: droppedCount,
    totalReturned: sorted.length,
    sources: rawResult.sources,
    products: sorted,
  });
}

async function handleImportKaina24(req, res) {
  try {
    const body = await readJsonBody(req);
    const payload = String(body.payload || '');
    const title = String(body.title || 'kaina24.lt įkeltas produktas').trim();
    const url = String(body.url || 'https://www.kaina24.lt/').trim();
    const days = Number(body.days || 7);

    const history = parseKaina24PriceGraphJs(payload);
    if (history.length === 0) {
      return sendJson(res, 400, {
        error:
          'Nerasta kainų istorijos taškų. Įklijuokite kaina24.lt `/price-graph/` JS atsakymą (pvz. `min.push([gd(2026,11,27), 727.99, ...])`).',
      });
    }

    const latest = history[history.length - 1];
    const analysis = analyzePriceDrop(history, days, {
      referenceDate: getVilniusToday(),
      liveLowestPrice: latest.price,
    });

    const product = {
      source: 'kaina24.lt (imported)',
      id: `imported-${Date.now()}`,
      title,
      url,
      image: null,
      lowPrice: latest.price,
      highPrice: null,
      offerCount: 1,
      cheapestSeller: latest.seller || null,
      offers: latest.seller ? [{ price: latest.price, seller: latest.seller, url }] : [],
      history,
      analysis,
    };

    return sendJson(res, 200, { product });
  } catch (err) {
    return sendJson(res, 400, { error: err.message });
  }
}

async function serveStatic(reqPath, res) {
  const cleanPath = reqPath === '/' ? '/index.html' : reqPath;
  const resolved = path.resolve(PUBLIC_DIR, `.${cleanPath}`);
  if (!resolved.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  try {
    const data = await fs.readFile(resolved);
    const ext = path.extname(resolved);
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
}

export function createAppServer() {
  return http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

      if (req.method === 'GET' && reqUrl.pathname === '/api/health') {
        return sendJson(res, 200, { ok: true, today: getVilniusToday() });
      }
      if (req.method === 'GET' && reqUrl.pathname === '/api/categories') {
        return sendJson(res, 200, { categories: KAINOS_CATEGORIES });
      }
      if (req.method === 'GET' && reqUrl.pathname === '/api/search') {
        return await handleApiSearch(reqUrl, res);
      }
      if (req.method === 'POST' && reqUrl.pathname === '/api/import-kaina24') {
        return await handleImportKaina24(req, res);
      }
      if (req.method === 'GET' && reqUrl.pathname === '/dropAnalyzer.js') {
        const analyzerCode = await fs.readFile(path.resolve(__dirname, './dropAnalyzer.js'));
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
        return res.end(analyzerCode);
      }
      if (req.method === 'GET') {
        return await serveStatic(reqUrl.pathname, res);
      }

      res.writeHead(405);
      res.end('Method Not Allowed');
    } catch (err) {
      sendJson(res, 500, { error: err.message || 'Internal server error' });
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = createAppServer();
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`Price Drop Finder running at http://127.0.0.1:${PORT}`);
  });
}
