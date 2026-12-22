// Servidor estático mínimo (sem dependências) — necessário porque o jogo usa
// ES modules, que o navegador bloqueia quando abertos direto do file://
// uso: node serve.mjs [porta] [--lan]
//   --lan  aceita conexões da rede local (para jogar no celular)
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const LAN = args.includes('--lan');
const PORT = Number(args.find((a) => /^\d+$/.test(a))) || 5173;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

/** Caminho no disco para a URL pedida, ou null se não puder ser servido. */
function resolve(url) {
  let rel;
  try { rel = decodeURIComponent(url.split('?')[0]); } catch { return null; } // URL malformada
  if (rel.includes('\0')) return null;
  const file = path.join(ROOT, rel === '/' ? 'index.html' : rel);
  const inside = path.relative(ROOT, file);
  // fora da pasta do jogo, ou pastas ocultas como .git
  if (inside.startsWith('..') || path.isAbsolute(inside)) return null;
  if (inside.split(path.sep).some((p) => p.startsWith('.'))) return null;
  return file;
}

const server = http.createServer((req, res) => {
  const file = resolve(req.url);
  if (!file) { res.writeHead(403).end('403'); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404).end('404'); return; }
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(data);
  });
});

server.on('error', (err) => {
  console.error(err.code === 'EADDRINUSE'
    ? `A porta ${PORT} já está em uso. Tente outra: node serve.mjs ${PORT + 1}`
    : err.message);
  process.exit(1);
});

server.listen(PORT, LAN ? '0.0.0.0' : 'localhost', () => {
  console.log(`Indy rodando em http://localhost:${PORT}`);
  if (!LAN) return;
  for (const nets of Object.values(os.networkInterfaces())) {
    for (const n of nets ?? []) {
      if (n.family === 'IPv4' && !n.internal) console.log(`  na rede local: http://${n.address}:${PORT}`);
    }
  }
});
