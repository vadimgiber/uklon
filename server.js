const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = __dirname;
const ORDERS = new Map();
const VIRTUAL_CARDS = {
  black: { label: 'Чорна картка (віртуальна)', mask: '•••• 5375' },
  white: { label: 'Біла картка (віртуальна)', mask: '•••• 4441' },
  monopay: { label: 'mono Pay (віртуальний)', mask: 'mono Pay' }
};

function loadEnv() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (match && !Object.hasOwn(process.env, match[1])) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
}
loadEnv();

const port = Number(process.env.PORT || 8765);
const mime = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.json':'application/json; charset=utf-8', '.svg':'image/svg+xml', '.png':'image/png', '.jpg':'image/jpeg', '.webp':'image/webp' };

function json(res, status, body) {
  res.writeHead(status, { 'content-type':'application/json; charset=utf-8', 'cache-control':'no-store' });
  res.end(JSON.stringify(body));
}
function readBody(req, limit = 16384) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (Buffer.byteLength(body) > limit) { reject(new Error('Завеликий запит')); req.destroy(); }
    });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}
function createReceiptCode() {
  return 'MONO-' + crypto.randomBytes(2).toString('hex').toUpperCase() + '-' + crypto.randomBytes(2).toString('hex').toUpperCase();
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  if (req.method === 'GET' && url.pathname === '/api/monobank/config') {
    return json(res, 200, { ready: true, virtual: true, provider: 'monobank-virtual', cards: VIRTUAL_CARDS });
  }
  if (req.method === 'POST' && url.pathname === '/api/monobank/checkout') {
    try {
      const input = JSON.parse(await readBody(req));
      const amount = Number(input.amount);
      if (!Number.isFinite(amount) || amount < 1 || amount > 100000) {
        return json(res, 400, { error: 'Сума віртуального платежу має бути від 1 до 100 000 ₴.' });
      }
      const id = 'mono_demo_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
      const order = {
        id,
        amount: Math.round(amount * 100) / 100,
        currency: 'UAH',
        description: String(input.description || 'Віртуальна поїздка Rukh').slice(0, 200),
        status: 'created',
        virtual: true,
        createdAt: new Date().toISOString()
      };
      ORDERS.set(id, order);
      return json(res, 200, { invoiceId: id, amount: order.amount, currency: 'UAH', description: order.description, status: order.status, virtual: true });
    } catch {
      return json(res, 400, { error: 'Не вдалося створити віртуальний рахунок monobank.' });
    }
  }
  if (req.method === 'POST' && url.pathname === '/api/monobank/confirm') {
    try {
      const input = JSON.parse(await readBody(req));
      const order = ORDERS.get(String(input.invoiceId || ''));
      if (!order) return json(res, 404, { error: 'Віртуальний рахунок не знайдено.' });
      const card = VIRTUAL_CARDS[String(input.cardId || 'black')] || VIRTUAL_CARDS.black;
      const tip = Math.max(0, Math.min(5000, Math.round((Number(input.tip) || 0) * 100) / 100));
      const totalAmount = Math.round((order.amount + tip) * 100) / 100;
      const outcome = String(input.outcome || 'success');
      const failureMessages = {
        insufficient_funds: 'Недостатньо коштів на віртуальній картці (тестова емуляція).',
        declined_3ds: 'Операцію відхилено на етапі 3-D Secure / підтвердження в додатку.',
        failure: 'Тестова відмова банку-емітента.'
      };
      const isSuccess = outcome === 'success';
      order.status = isSuccess ? 'success' : 'failure';
      order.mode = input.mode === 'instant' ? 'instant' : 'emulation';
      order.tip = tip;
      order.totalAmount = totalAmount;
      order.cardLabel = card.label;
      order.cardMask = card.mask;
      order.failureReason = isSuccess ? null : (failureMessages[outcome] || failureMessages.failure);
      order.receipt = isSuccess ? (order.receipt || createReceiptCode()) : null;
      order.updatedAt = new Date().toISOString();
      return json(res, 200, {
        invoiceId: order.id,
        status: order.status,
        mode: order.mode,
        amount: order.amount,
        tip: order.tip,
        totalAmount: order.totalAmount,
        currency: order.currency,
        receipt: order.receipt,
        failureReason: order.failureReason,
        cardLabel: order.cardLabel,
        cardMask: order.cardMask,
        virtual: true
      });
    } catch {
      return json(res, 400, { error: 'Не вдалося обробити віртуальну оплату monobank.' });
    }
  }
  if (req.method === 'GET' && url.pathname === '/api/monobank/orders') {
    const order = ORDERS.get(url.searchParams.get('invoice_id') || '');
    if (!order) return json(res, 404, { error: 'Віртуальний рахунок не знайдено.' });
    return json(res, 200, {
      invoiceId: order.id,
      status: order.status,
      mode: order.mode || 'emulation',
      amount: order.amount,
      tip: order.tip || 0,
      totalAmount: order.totalAmount || order.amount,
      currency: order.currency,
      receipt: order.receipt || null,
      failureReason: order.failureReason || null,
      cardLabel: order.cardLabel || null,
      cardMask: order.cardMask || null,
      virtual: true
    });
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD, POST' });
    return res.end('Method Not Allowed');
  }
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch { res.writeHead(400); return res.end('Bad Request'); }
  const target = path.resolve(ROOT, '.' + (pathname === '/' ? '/index.html' : pathname));
  if (!target.startsWith(ROOT + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(target, (error, contents) => {
    if (error) { res.writeHead(404); return res.end('Not Found'); }
    res.writeHead(200, { 'content-type': mime[path.extname(target)] || 'application/octet-stream', 'x-content-type-options': 'nosniff' });
    res.end(req.method === 'HEAD' ? undefined : contents);
  });
});

server.listen(port, () => console.log('Rukh demo server (virtual monobank): http://localhost:' + port));
