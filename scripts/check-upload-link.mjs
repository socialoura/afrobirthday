// Run locally: node scripts/check-upload-link.mjs. No live DB, credentials or network.
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { randomBytes, randomUUID } from 'node:crypto';
import ts from 'typescript';
const require = createRequire(import.meta.url);
function load(file, imports) {
  const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const out = {};
  new Function('exports', 'require', code)(out, name => { assert.ok(name in imports); return imports[name]; });
  return out;
}
const file = 'src/app/api/admin/orders/upload-link/route.ts';
assert.ok(existsSync(file), 'missing authenticated upload link route');
process.env.ADMIN_TOKEN_SECRET = randomBytes(32).toString('hex');
const auth = load('src/lib/auth.ts', { crypto: require('crypto') });
const id = randomUUID(), admin = auth.createAdminToken('test');
let order = { id, status:'paid', order_status:'pending' }, reads = 0;
const deps = { 'next/server':require('next/server'), '@/lib/auth':auth, '@/lib/db':{getOrderById: async key => { reads++; return order?.id === key ? order : null; }} };
const { POST } = load(file, deps);
const call = (orderId, token=admin) => POST(new Request('https://example.invalid/api/admin/orders/upload-link', {method:'POST', headers:{ Authorization:`Bearer ${token}`, 'Content-Type':'application/json' },body: JSON.stringify({orderId})}));
assert.equal((await call(id,'')).status,401);
assert.equal((await call(id,auth.createUploadToken(id))).status,401);
assert.equal((await call(id.slice(0,8))).status,400);
assert.equal(reads,0);
assert.equal((await call(randomUUID())).status,404);
for (const change of [{status:'unpaid'},{status:'refunded'},{order_status:'cancelled'},{order_status:'completed'},{final_video_sent_at:'sent'},{final_video_url:'existing'}]) {
  const saved=order; order={...order,...change};assert.equal((await call(id)).status,409);order=saved;
}
const get = load('src/app/api/upload-final/order/route.ts',deps).GET;
for (const state of ['processing','pending']) {
  order.order_status=state;
  const res=await call(id);assert.equal(res.status,200);assert.match(res.headers.get('cache-control'),/no-store/);
  const {path}=await res.json();assert.ok(path.startsWith(`/admin/upload/${id}?t=`));
  const token=new URL(path,'https://example.invalid').searchParams.get('t');
  const open = key => get(new Request(`https://example.invalid/api/upload-final/order?orderId=${key}&t=${token}`));
  assert.equal((await open(id)).status,200);assert.equal((await open(randomUUID())).status,401);
  const now=Date.now;try {Date.now=()=>now()+14*86400000+1000;assert.equal((await open(id)).status,401);} finally { Date.now=now; }
}
console.log('OK: admin only, eligibility, private response, order-scoped opening without login, expiry');
