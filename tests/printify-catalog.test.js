const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

async function tests(t) {
  const calls = [];
  let user = { email: 'seller@example.test' }, keyOk = true, owner = 'seller@example.test', plan = 'pro';
  let result = Response.json([]);
  const env = { KV: {}, PRINTIFY_SITE:'sitetest',PRINTIFY_SHOP:'85',PRINTIFY_TOKEN:'mock-read-only-catalog-token',STRIPE_SECRET_KEY:'sk_test_demo',STRIPE_WEBHOOK_SECRET_TEST:'mock',PF_DB:{}, PRINTIFY_IMPORT_ENABLED: '1' };
  const globals = vm.createContext({
    Response, AbortSignal, SUPPORT_EMAIL: 'support@example.test',
    getSession: async () => user, wsSiteOwner: async () => owner,
    siteKeyOk: async () => keyOk, wsPlanOf: async () => plan, wsRate: async () => true,
    succeed: Response.json,
    fetch: async (url, opts) => { calls.push({ url, opts }); return result; },
  });
  vm.runInContext(readFileSync(join(__dirname, '../src/47-printify.js'), 'utf8'), globals);
  const token = 'mock-read-only-catalog-token';
  const req = (extra = {}, e = env) => globals.doPrintifyCatalog(new Request('http://localhost/api/printify/catalog', {
    method: 'POST', body: JSON.stringify({ siteId: 'sitetest', key: 'site-key', token, ...extra }),
  }), e);
  assert.equal((await req({}, { KV: {} })).status, 404);
  user = null;
  assert.equal((await req()).status, 403);
  user = { email: 'seller@example.test' };
  owner = 'different@example.test';
  assert.equal((await req()).status, 403);
  owner = user.email;
  keyOk = false;
  assert.equal((await req()).status, 403);
  keyOk = true;
  plan = 'free';
  assert.equal((await req()).status, 403);
  plan = 'pro';
  assert.equal((await req({ shop: '../bad' })).status, 400);
  assert.equal((await req({ page: 0 })).status, 400);
  assert.equal((await req({ shop: '86' })).status, 403);
  assert.equal(calls.length, 0);
  t.ok(true, 'feature flag, owner, key, plan, and path gates run before external requests');

  result = Response.json([{ id: 85, title: 'Shop', token }, { id: '/bad', title: 'bad' }]);
  const shops = await (await req()).json();
  assert.deepEqual(shops, { shops: [{ id: '85', name: 'Shop' }] });
  assert.equal(calls[0].url, 'https://api.printify.com/v1/shops.json');
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer ' + token);
  assert.equal(calls[0].opts.redirect, 'error');
  t.ok(true, 'uses the official fixed API origin, filters shop output, and refuses redirects');

  result = Response.json({ last_page: 9, data: [
    { id: 'abc', title: 'A shirt', description: '<b>Short</b>  text',
      images: [{ src: 'javascript:bad', is_default: true }, { src: 'https://images.printify.com/shirt.png' }],
      variants: [{ price: 599 }], api_token: token },
    { id: '', title: 'Skip' },
  ] });
  const catalog = await (await req({ shop: '85', page: 8 })).json();
  assert.deepEqual(catalog, { items: [{ id: 'abc', name: 'A shirt', desc: 'Short text', img: 'https://images.printify.com/shirt.png' }], hasNext: true });
  assert.equal(calls[1].url, 'https://api.printify.com/v1/shops/85/products.json?page=8&limit=25');
  t.ok(true, 'paginates beyond 200 items and maps only the fields the importer supports');

  result = new Response(token, { status: 401 });
  let res = await req({ shop: '85' });
  assert.equal(res.status, 422);
  assert.ok(!(await res.text()).includes(token));
  result = new Response(token, { status: 429 });
  res = await req();
  assert.equal(res.status, 429);
  assert.ok(!(await res.text()).includes(token));
  t.ok(true, 'provider error bodies and credentials are never returned');
}
module.exports = async ({ browser, base }, t) => {
  await tests(t);
  const { openPage } = require('./lib');
  const page = await openPage(browser, {});
  try {
    const requests = [];
    let failedLoad=true,saved=[];
    await page.setRequestInterception(true);
    page.on('request', req => {
      const url = new URL(req.url());
      if(url.pathname==='/products'){
        if(req.method()==='POST')saved=JSON.parse(req.postData()).products;
        void req.respond({status:failedLoad?503:200,contentType:'application/json',body:JSON.stringify({products:saved})});
        return;
      }
      if(url.origin!==base){void req.abort();return;}
      if (url.pathname !== '/api/printify/catalog') { void req.continue(); return; }
      const input = JSON.parse(req.postData());
      requests.push({ url: req.url(), shop: input.shop, page: input.page });
      const body = input.product ? {pf:{id:input.product,shop:"85",variants:[{id:1,price:500}],fields:[]}} : !input.shop ? { shops: [{ id: '85', name: 'Shop' }] }
        : { items: [{ id: 'p' + input.page, name: 'Catalog product ' + input.page, img: '', desc: 'Review me' }], hasNext: input.page < 2 };
      void req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    });
    await page.goto(base);
    await page.waitForFunction(() => typeof window.wsOpenProducts === 'function');
    await page.evaluate(() => { window._wsSite = 'testsite'; window._wsKey = 'test-key'; window.wsOpenProducts(); });
    const root = '#wsProdModal';
    await page.waitForFunction(()=>document.querySelector('#wsProdRows').textContent.includes('Could not load'));
    t.ok(await page.$eval('#wsProdSave',b=>b.disabled),'failed catalog reads cannot overwrite existing products');
    failedLoad=false;
    await page.evaluate(()=>window.wsOpenProducts());
    await page.waitForSelector(root+' summary',{visible:true});
    await page.click(root + ' summary');

    const click = name => page.evaluate((root, name) => {
      [...document.querySelectorAll(root + ' button')].find(b => b.textContent === name).click();
    }, root, name);
    await click('Find my shops');
    await page.waitForFunction(() => document.querySelector('#wsProdModal input[type=checkbox]'));
    await page.click(root + ' input[type=checkbox]');
    await click('Next page');
    await page.waitForFunction(() => document.querySelector('#wsProdModal [role=status]').textContent.includes('Page 2'));
    await page.click(root + ' input[type=checkbox]');
    await click('Add 2 selected to editor');
    await page.waitForFunction(()=>document.querySelectorAll('#wsProdModal small').length>=2);
    const state = await page.evaluate(root => ({
      names: Array.from(document.querySelectorAll(root + ' input[data-k=name]')).map(e => e.value).filter(Boolean),
      prices: Array.from(document.querySelectorAll(root + ' input[data-k=price]')).some(e => e.value),
      token: document.querySelector(root + ' input[type=password]'),
    }), root);
    t.eq(state.names.join(','), 'Catalog product 1,Catalog product 2', 'editor adds reviewed drafts from both pages');
    t.ok(state.prices && !state.token, 'imported drafts have variant prices and no token prompt');
    t.ok(requests.length === 5 && requests.every(r => !r.url.includes('?')), 'catalog requests never put credentials in the URL');
    await click('Save products');
    await page.waitForSelector(root,{hidden:true});
    t.eq(saved.map(p=>p.pf.id).join(','),'p1,p2','saved editor rows keep source identifiers');
    t.eq(page._wsErrors.length, 0, 'catalog UI has no unhandled JS errors');
  } finally { await page.close(); }
};
if (require.main === module) tests({ ok: (_ok, message) => console.log('PASS ' + message) }).catch(e => { console.error(e); process.exitCode = 1; });
