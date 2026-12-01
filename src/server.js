import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  handleCategories,
  handleHealth,
  handleImportKaina24,
  handleSearch,
  sendJson,
} from './apiHandlers.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../public');
const PORT = Number(process.env.PORT || 3456);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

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

    res.writeHead(200, {
      'Content-Type':
        MIME_TYPES[ext] || 'application/octet-stream',
    });

    res.end(data);
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
}

export function createAppServer() {
  return http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(
        req.url,
        `http://${req.headers.host || 'localhost'}`
      );

      if (reqUrl.pathname === '/api/health')
        return handleHealth(req, res);

      if (reqUrl.pathname === '/api/categories')
        return handleCategories(req, res);

      if (reqUrl.pathname === '/api/search')
        return await handleSearch(req, res);

      if (reqUrl.pathname === '/api/import-kaina24')
        return await handleImportKaina24(req, res);

      if (req.method === 'GET')
        return await serveStatic(reqUrl.pathname, res);

      res.writeHead(405);
      res.end('Method Not Allowed');
    } catch (err) {
      sendJson(res, 500, {
        error: err.message || 'Internal server error',
      });
    }
  });
}

const server = createAppServer();

export default server;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  server.listen(PORT, '127.0.0.1', () => {
    console.log(
      `Price Drop Finder running at http://127.0.0.1:${PORT}`
    );
  });
}
