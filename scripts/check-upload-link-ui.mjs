import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { chromium } from 'playwright-core';
const file='src/components/admin/UploadLink.tsx';
assert.ok(fs.existsSync(file),'missing upload link button');
const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{jsx:ts.JsxEmit.React,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN || '/usr/bin/chromium'});
try {
 const page=await browser.newPage({viewport:{width:375,height:700}});
 await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<div id="root"></div>'}));
 await page.goto('https://test.invalid/');
 for(const name of ['react','react-dom'])await page.addScriptTag({path:`node_modules/${name}/umd/${name}.production.min.js`});
 await page.evaluate(code=>{
   const exports={};new Function('exports','require',code)(exports,()=>React);
   const root=ReactDOM.createRoot(document.querySelector('#root'));
   window.show=id=>root.render(React.createElement(exports.UploadLink,{orderId:id,key:id,headers:{Authorization:'Bearer test'}}));
   window.fetch=async(url,init)=>{
     if(url!='/api/admin/orders/upload-link'||init.method!='POST'||init.headers.Authorization!=='Bearer test')throw Error();
     const id=JSON.parse(init.body).orderId;
     return new Response(JSON.stringify({path:`/admin/upload/${id}?t=example`}),{status:id==='expired'?401:200});
   };
   Object.defineProperty(navigator,'clipboard',{value:{writeText:async s=>{if(window.fail)throw Error();window.copied=s;}}});show('one');
 },code);
 page.setDefaultTimeout(4000);
 const click=()=>page.getByRole('button',{name:"Copier le lien d’upload"}).click();
 await click();await page.getByText('Lien copié', {exact:false}).waitFor();
 assert.equal(await page.evaluate(()=>window.copied),'https://test.invalid/admin/upload/one?t=example');
 await page.evaluate(()=>{window.fail=true;show('two')});await click();
 assert.equal(await page.locator('input').inputValue(),'https://test.invalid/admin/upload/two?t=example');
 await page.evaluate(()=>show('expired'));await click();await page.getByText(/reconnecte/i).waitFor();assert.equal(await page.locator('input').count(),0);
 console.log('OK: copy, manual fallback, order switch, expired session');
} finally {await browser.close()}
