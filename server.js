import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT || 3000);
const MAX_TEXT_BYTES = 4500;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 12;
const requestLog = new Map();
const TTS_BIN = process.env.EDGE_TTS_BIN || 'edge-tts';

// Voces neuronales disponibles en el servicio en línea de Microsoft Edge.
const VOICES = Object.freeze({
  'es-female': { name: 'es-CO-SalomeNeural', language: 'es' },
  'es-male': { name: 'es-CO-GonzaloNeural', language: 'es' },
  'en-female': { name: 'en-US-AriaNeural', language: 'en' },
  'en-male': { name: 'en-US-GuyNeural', language: 'en' }
});

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon'
};
let ttsAvailable;

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
  res.end(body);
}

function rateLimit(req) {
  const ip = req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const recent = (requestLog.get(ip) || []).filter((time) => now - time < RATE_LIMIT_WINDOW_MS);
  if (recent.length >= RATE_LIMIT_MAX) { requestLog.set(ip, recent); return false; }
  recent.push(now); requestLog.set(ip, recent);
  if (requestLog.size > 1000) for (const [key, times] of requestLog) if (!times.some((time) => now - time < RATE_LIMIT_WINDOW_MS)) requestLog.delete(key);
  return true;
}

async function readBody(req, limit = 32 * 1024) {
  const chunks = []; let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error('La solicitud es demasiado grande.'), { statusCode: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function checkTts() {
  if (ttsAvailable !== undefined) return ttsAvailable;
  try { await execFileAsync(TTS_BIN, ['--help'], { timeout: 8000 }); ttsAvailable = true; }
  catch { ttsAvailable = false; }
  return ttsAvailable;
}

function percent(value) {
  const rounded = Math.round(value);
  return `${rounded >= 0 ? '+' : ''}${rounded}%`;
}

async function handleGenerate(req, res) {
  if (!(await checkTts())) {
    return sendJson(res, 503, { error: 'El motor gratuito no está instalado en el servidor. Instala los requisitos con: pip install -r requirements.txt' });
  }
  if (!rateLimit(req)) return sendJson(res, 429, { error: 'Has realizado muchas generaciones seguidas. Espera un minuto e inténtalo de nuevo.' });

  let data;
  try { data = JSON.parse(await readBody(req)); }
  catch (error) { return sendJson(res, error.statusCode || 400, { error: error.statusCode ? error.message : 'La solicitud no contiene un JSON válido.' }); }

  const text = typeof data.text === 'string' ? data.text.trim() : '';
  const voice = VOICES[data.voiceId];
  const expectedLanguage = data.language === 'en' ? 'en' : data.language === 'es' ? 'es' : null;
  const speed = Number(data.speed ?? 1);
  const pitch = Number(data.pitch ?? 0);
  if (!text) return sendJson(res, 400, { error: 'Escribe o pega un texto antes de generar el audio.' });
  if (Buffer.byteLength(text, 'utf8') > MAX_TEXT_BYTES) return sendJson(res, 400, { error: `El texto supera el límite de ${MAX_TEXT_BYTES} bytes. Divídelo en fragmentos más pequeños.` });
  if (!voice) return sendJson(res, 400, { error: 'La voz seleccionada no está disponible.' });
  if (!expectedLanguage || voice.language !== expectedLanguage) return sendJson(res, 400, { error: 'La voz no corresponde al idioma seleccionado.' });
  if (!Number.isFinite(speed) || speed < 0.5 || speed > 1.5) return sendJson(res, 400, { error: 'La velocidad debe estar entre 0,50× y 1,50×.' });
  if (!Number.isFinite(pitch) || pitch < -10 || pitch > 10) return sendJson(res, 400, { error: 'El tono debe estar entre -10 y +10.' });

  const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'audiogen-'));
  const outputPath = path.join(tempDir, `${crypto.randomUUID()}.mp3`);
  const rate = percent((speed - 1) * 100);
  // Edge TTS expresa el tono en Hz; este mapeo suave convierte el control de semitonos.
  const pitchHz = Math.round((Math.pow(2, pitch / 12) - 1) * 100);
  const pitchArg = `${pitchHz >= 0 ? '+' : ''}${pitchHz}Hz`;
  try {
    await execFileAsync(TTS_BIN, ['--voice', voice.name, '--text', text, '--rate', rate, '--pitch', pitchArg, '--write-media', outputPath], {
      timeout: 90000, maxBuffer: 2 * 1024 * 1024, windowsHide: true
    });
    const audio = await fsp.readFile(outputPath);
    if (!audio.length) throw new Error('El servicio no devolvió datos de audio.');
    res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': audio.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(audio);
  } catch (error) {
    console.error('Edge TTS error:', error.stderr?.toString?.() || error.message);
    const detail = error.killed ? 'La generación tardó demasiado.' : 'No se pudo generar el audio. Comprueba tu conexión a internet e inténtalo de nuevo.';
    sendJson(res, 502, { error: detail });
  } finally {
    await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

function serveStatic(req, res, pathname) {
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch { return sendJson(res, 400, { error: 'Ruta no válida.' }); }
  if (decoded === '/') decoded = '/index.html';
  const filePath = path.resolve(PUBLIC_DIR, `.${decoded}`);
  if (!filePath.startsWith(`${PUBLIC_DIR}${path.sep}`)) return sendJson(res, 403, { error: 'Acceso denegado.' });
  fs.stat(filePath, (error, stats) => {
    if (error || !stats.isFile()) return sendJson(res, 404, { error: 'No encontrado.' });
    const contentType = MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': contentType, 'Content-Length': stats.size, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
    fs.createReadStream(filePath).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; media-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'");
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (req.method === 'GET' && url.pathname === '/api/status') {
    const configured = await checkTts();
    return sendJson(res, 200, { configured, provider: 'Edge TTS (sin clave API)', message: configured ? 'Motor gratuito disponible en el servidor.' : 'Falta instalar edge-tts en el servidor.' });
  }
  if (req.method === 'POST' && url.pathname === '/api/generate') return handleGenerate(req, res);
  if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'Método no permitido.' });
  return serveStatic(req, res, url.pathname);
});

server.listen(PORT, '0.0.0.0', async () => {
  console.log(`AudioGen disponible en http://localhost:${PORT}`);
  if (!(await checkTts())) console.log('Falta instalar edge-tts: pip install -r requirements.txt');
});
