const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = __dirname;
const ORDERS = new Map();

function loadEnv() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (match && !Object.hasOwn(process.env, match[1])) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
}
loadEnv();

const publicKey = process.env.LIQPAY_PUBLIC_KEY || '';
const privateKey = process.env.LIQPAY_PRIVATE_KEY || '';
const publicBase = (process.env.PUBLIC_BASE_URL || 'http://localhost:' + (process.env.PORT || 8765)).replace(/\/$/, '');
const callbackUrl = process.env.LIQPAY_CALLBACK_URL || '';
const port = Number(process.env.PORT || 8765);
const mime = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.json':'application/json; charset=utf-8', '.svg':'image/svg+xml', '.png':'image/png', '.jpg':'image/jpeg', '.webp':'image/webp' };

function json(res, status, body) {
  res.writeHead(status, { 'content-type':'application/json; charset=utf-8', 'cache-control':'no-store' });
  res.end(JSON.stringify(body));
}
function sign(data) {
  return crypto.createHash('sha3-256').update(privateKey + data + privateKey, 'utf8').digest('base64');
}
function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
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
function htmlEscape(value) {
  return String(value).replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
}
function checkoutData(order) {
  const params = {
    version: 7,
    public_key: publicKey,
    action: 'pay',
    amount: order.amount.toFixed(2),
    currency: 'UAH',
    description: order.description,
    order_id: order.id,
    sandbox: 1,
    language: 'uk',
    result_url: publicBase + '/?liqpay_order_id=' + encodeURIComponent(order.id)
  };
  if (callbackUrl) params.server_url = callbackUrl;
  return Buffer.from(JSON.stringify(params), 'utf8').toString('base64');
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  if (req.method === 'GET' && url.pathname === '/api/liqpay/config') {
    return json(res, 200, { ready: Boolean(publicKey.startsWith('sandbox_') && privateKey.startsWith('sandbox_')), sandboxOnly: true });
  }
  if (req.method === 'POST' && url.pathname === '/api/liqpay/checkout') {
    if (!publicKey.startsWith('sandbox_') || !privateKey.startsWith('sandbox_')) return json(res, 503, { error:'Додай тестові ключі LiqPay із префіксом sandbox_ у файл .env.' });
    try {
      const input = JSON.parse(await readBody(req));
      const amount = Number(input.amount);
      if (!Number.isFinite(amount) || amount < 1 || amount > 100000) return json(res, 400, { error:'Сума тестового платежу має бути від 1 до 100 000 ₴.' });
      const id = 'rukh_' + crypto.randomUUID().replace(/-/g, '');
      const order = { id, amount: Math.round(amount * 100) / 100, description: String(input.description || 'Демо-поїздка Rukh').slice(0, 200), status:'created', createdAt:new Date().toISOString() };
      const data = checkoutData(order);
      ORDERS.set(id, order);
      return json(res, 200, { action:'https://www.liqpay.ua/api/3/checkout', data, signature:sign(data), orderId:id });
    } catch {
      return json(res, 400, { error:'Не вдалося створити тестовий платіж.' });
    }
  }
  if (req.method === 'POST' && url.pathname === '/api/liqpay/callback') {
    if (!privateKey.startsWith('sandbox_')) return json(res, 503, { error:'Тестовий LiqPay не налаштовано.' });
    try {
      const body = new URLSearchParams(await readBody(req));
      const data = body.get('data') || '';
      const signature = body.get('signature') || '';
      if (!data || !safeEqual(sign(data), signature)) return json(res, 400, { error:'Невірний підпис LiqPay.' });
      const payload = JSON.parse(Buffer.from(data, 'base64').toString('utf8'));
      const order = ORDERS.get(String(payload.order_id || ''));
      if (!order || Number(payload.amount) !== order.amount || payload.currency !== 'UAH' || payload.public_key !== publicKey) return json(res, 404, { error:'Замовлення не знайдено або його дані не збігаються.' });
      order.status = String(payload.status || 'unknown');
      order.paymentId = payload.payment_id || null;
      order.updatedAt = new Date().toISOString();
      return json(res, 200, { received:true });
    } catch {
      return json(res, 400, { error:'Не вдалося обробити callback LiqPay.' });
    }
  }
  if (req.method === 'GET' && url.pathname === '/api/liqpay/orders') {
    const order = ORDERS.get(url.searchParams.get('order_id') || '');
    if (!order) return json(res, 404, { error:'Замовлення не знайдено. Для перевірки callback налаштуй доступну з інтернету HTTPS адресу.' });
    return json(res, 200, { orderId:order.id, status:order.status, amount:order.amount, currency:'UAH', sandbox:true });
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow:'GET, HEAD, POST' }); return res.end('Method Not Allowed');
  }
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch { res.writeHead(400); return res.end('Bad Request'); }
  const target = path.resolve(ROOT, '.' + (pathname === '/' ? '/index.html' : pathname));
  if (!target.startsWith(ROOT + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(target, (error, contents) => {
    if (error) { res.writeHead(404); return res.end('Not Found'); }
    res.writeHead(200, { 'content-type':mime[path.extname(target)] || 'application/octet-stream', 'x-content-type-options':'nosniff' });
    res.end(req.method === 'HEAD' ? undefined : contents);
  });
});

server.listen(port, () => console.log('Rukh demo server: http://localhost:' + port));
