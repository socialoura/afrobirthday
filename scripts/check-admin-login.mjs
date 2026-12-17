// Offline regression check with a fresh in-memory route and dummy credentials.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const env = { ADMIN_USERNAME: randomUUID(), ADMIN_PASSWORD: randomUUID(), ADMIN_TOKEN_SECRET: randomUUID() };
let now = Date.now();
function load(file, deps) {
  const source = fs.readFileSync(file, 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = {};
  new Function('exports','require','process','Date',code)(mod, key => {
    assert.ok(Object.hasOwn(deps,key)); return deps[key];
  }, {env}, {now: () => now});
  return mod;
}
const auth = load('src/lib/auth.ts', {crypto: require('crypto')});
const { POST } = load('src/app/api/admin/login/route.ts', {'@/lib/auth':auth, 'next/server':require('next/server')});
const valid = {username: env.ADMIN_USERNAME, password: env.ADMIN_PASSWORD};
const login = (body=valid) => POST(new Request('https://example.invalid/api/admin/login', {method:'POST', body:typeof body==='string'?body:JSON.stringify(body)}));
for (let i=0;i<20;i++) {
  const res = await login();
  assert.equal(res.status,200,`valid login ${i+1}`);
  assert.ok(auth.verifyAdminToken((await res.json()).token));
}
for (const body of [null,{},'not-json',{...valid,password:'wrong'},{...valid,username:'wrong'}]) {
  const res = await login(body); assert.equal(res.status,401);assert.ok(!('token' in await res.json()));
}
const limited = await login();assert.equal(limited.status,429);assert.equal(limited.headers.get('Retry-After'),'900');
now+=899999;assert.equal((await login()).headers.get('Retry-After'),'1');
now++;assert.equal((await login()).status,200);
const batch=await Promise.all(Array.from({length:8},()=>login({})));
assert.deepEqual(batch.map(r=>r.status),[401,401,401,401,401,429,429,429]);
console.log('PASS: 20 valid logins, invalid credentials, malformed requests, Retry-After, expiry, concurrent failures');
