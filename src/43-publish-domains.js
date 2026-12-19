// ───────────────────────────────────────────────────────────
// PUBLISH — host generated sites live on websprout.app subdomains
// ───────────────────────────────────────────────────────────
const RESERVED_SLUGS = ['www','sites','app','api','inbox','preview','admin','mail','blog','help','support','status','cdn','assets','static','dashboard','login','signup','sign-up','docs','about','terms','privacy','deploy','render','generate','stats','track','chat','modify','publish','unpublish','s','og','robots','sitemap','success',
  'billing','account','accounts','auth','oauth','pay','payment','payments','checkout','secure','security-check','portal','dev','staging','test','m','email','webmail','smtp','ns','ns1','ns2','mx','ftp','abuse','report','legal','privacy-choices','team','official','verify','store','shop'];
function slugify(s){ return String(s||'').toLowerCase().replace(/[^a-z0-9-]+/g,'-').replace(/^-+|-+$/g,'').slice(0,40); }

const PUB_404 = '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Site not found</title><style>body{font-family:-apple-system,Segoe UI,Arial,sans-serif;background:#060d05;color:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;text-align:center}.b{max-width:420px;padding:24px}.m{font-size:40px;margin-bottom:10px}a{color:#4ade80;font-weight:700;text-decoration:none}</style></head><body><div class="b"><div class="m">🌱</div><h1 style="font-size:22px;margin:0 0 8px">This site isn\'t published yet</h1><p style="color:rgba(255,255,255,.72);line-height:1.6">There\'s no live site at this address. <br>Build your own in seconds at <a href="https://websprout.app">websprout.app</a>.</p></div></body></html>';

function withBadge(html){
  if (!html) return html;
  // Always add the badge on free sites. Drop any copy already in the stored page (older publishes baked one in) so it
  // shows exactly once; the text "ws-badge" in a page can no longer switch it off.
  html = html.replace(/<style id="ws-badge-css">[\s\S]*?<\/style>/g, '').replace(/<div id="ws-badge"[^>]*>[\s\S]*?<\/a><\/div>/g, '');
  // The cart pill (engine .wsp-cart, legacy #wsCartBtn) also sits bottom-right: lift it above the badge, and hide
  // the badge while the cart drawer is open so it never covers the drawer.
  const b = '<style id="ws-badge-css">body #ws-badge[id]{display:flex!important;visibility:visible!important;opacity:1!important;position:fixed!important;z-index:2147483600!important;transform:none!important;clip-path:none!important;filter:none!important;pointer-events:auto!important}.wsp-cart,#wsCartBtn{bottom:64px!important}.wsp-draw.on~#ws-badge{display:none!important}@media(max-width:480px){#ws-badge{font-size:11px!important;padding:6px 10px!important;bottom:10px!important;right:10px!important}.wsp-cart,#wsCartBtn{bottom:56px!important;right:12px!important}}@media(max-width:700px){body.has-bar #ws-badge{bottom:calc(var(--bar-h,64px) + 10px)!important}body.has-bar .wsp-cart,body.has-bar #wsCartBtn{bottom:calc(var(--bar-h,64px) + 56px)!important}body.has-bar .ws-top{bottom:calc(var(--bar-h,64px) + 18px)}}</style><div id="ws-badge" style="position:fixed;bottom:14px;right:14px;z-index:2147483600;display:flex;align-items:center;gap:6px;background:rgba(15,26,13,.92);color:#fff;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Arial,sans-serif;font-size:12px;font-weight:600;padding:7px 12px;border-radius:100px;text-decoration:none;box-shadow:0 4px 16px rgba(0,0,0,.28);border:1px solid rgba(255,255,255,.14);line-height:1"><a href="https://websprout.app/?utm_source=badge&utm_medium=referral&ref=badge" target="_blank" rel="noopener" style="color:inherit;text-decoration:none">🌱 Built with Websprout — make yours free</a><a href="https://websprout.app/report" target="_blank" rel="noopener nofollow" aria-label="Report this site" style="color:inherit;opacity:.62;text-decoration:none;border-left:1px solid rgba(255,255,255,.25);padding-left:7px;font-weight:500">Report</a></div>';
  const i = html.lastIndexOf('</body>');
  return i > -1 ? html.slice(0,i) + b + html.slice(i) : html + b;
}
function normalizePagePath(p){
  if (!p) return '';
  p = String(p).toLowerCase().trim();
  while (p.charAt(0) === '/') p = p.slice(1);
  while (p.length && p.charAt(p.length-1) === '/') p = p.slice(0, -1);
  return p;
}
function pubPage404(base){
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Page not found</title><style>body{font-family:-apple-system,Segoe UI,Arial,sans-serif;background:#060d05;color:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;text-align:center}.b{max-width:420px;padding:24px}.m{font-size:40px;margin-bottom:10px}a{color:#4ade80;font-weight:700;text-decoration:none}</style></head><body><div class="b"><div class="m">&#127793;</div><h1 style="font-size:22px;margin:0 0 8px">Page not found</h1><p style="color:rgba(255,255,255,.72);line-height:1.6">This page does not exist on this site. <br><a href="' + htmlAttr(base || '/') + '">Back to home</a>.</p></div></body></html>';
}
// Owner redirects baked into the published home by the engine (old page path -> new path, '' = home).
function pubRedirects(home){
  try { const m = /<script type="application\/json" id="ws-redirects">([^<]*)<\/script>/.exec(home || ''); const o = m ? JSON.parse(m[1]) : null; return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {}; } catch(e){ return {}; }
}
// Follows the redirect chain from an unknown path to a page that exists (at most 5 hops); null when there is none.
function pubRedirectTarget(home, pg, known){
  const rd = pubRedirects(home); let p = pg;
  for (let hop = 0; hop < 5 && Object.prototype.hasOwnProperty.call(rd, p); hop++){ p = normalizePagePath(rd[p]); if (!/^[a-z0-9/_-]*$/.test(p)) return null; if (known(p)) return p; }
  return null;
}
function pubTitleCase(s){ return String(s || '').replace(/[-_]+/g, ' ').trim().replace(/(^|\s)\S/g, function(c){ return c.toUpperCase(); }); }
// A branded 404: the site's own header, footer and colours around a "Page not found" band (engine-rendered),
// with every page link pointing at the site's base (works under websprout.app/s/<slug>/ too).
function pubBranded404(home, base){
  base = base || '/';
  const i = (home || '').indexOf('<main'), j = (home || '').lastIndexOf('</main>');
  if (i < 0 || j < i || home.indexOf('data-top') < 0 || typeof WSENGINE === 'undefined' || !WSENGINE.notFoundBand) return pubPage404(base);
  const un = function(s){ return String(s || '').replace(/&amp;/g, '&'); };
  const tel = un((home.match(/href="(tel:[^"]+)"/) || [])[1]), mail = un((home.match(/href="(mailto:[^"]+)"/) || [])[1]);
  let h = home.slice(0, i) + '<main>' + WSENGINE.notFoundBand({ home: base, tel: tel, mail: mail }) + home.slice(j);
  h = h.replace(/window\.__wsInitPath=("(?:[^"\\]|\\.)*");/g, '');
  const brand = ((home.match(/<title>([^<]*)<\/title>/) || [])[1] || '').split('|')[0].trim();
  h = h.replace(/<title>[^<]*<\/title>/, '<title>Page not found' + (brand ? ' | ' + brand : '') + '</title>');
  h = h.replace(/href="#\/([^"]*)"/g, function(m, p){ return 'href="' + htmlAttr(base + p) + '"'; }).replace(/href="#"/g, 'href="' + htmlAttr(base) + '"').replace(/href="#([^"/][^"]*)"/g, function(m, a){ return 'href="' + htmlAttr(base) + '#' + a + '"'; });
  h = h.replace(/<head>/i, '<head><meta name="robots" content="noindex">');
  return h;
}
// Who gets paid for this site's sales, if anyone. Bound to the server-recorded site OWNER account (wsSiteOwner), never to the
// owner-editable notify address. { platform:true } = the platform owner's own site (charges on the platform account);
// { account:'acct_...' } = a Pro owner with a ready Stripe Connect account; null = this site cannot take payments.
async function wsPayee(env, sid){
  if (!sid || !env || !env.KV) return null;
  try {
    const own = await wsSiteOwner(env, sid);
    if (!own) return null;
    if (own === SUPPORT_EMAIL.toLowerCase()) return { owner: own, platform: true, account: '' };
    const u = JSON.parse((await env.KV.get('user:' + own)) || 'null');
    if (u && u.plan === 'pro' && u.stripeConnect && u.stripeConnectReady) return { owner: own, platform: false, account: u.stripeConnect };
  } catch(e){}
  return null;
}
async function pubCanCheckout(env, sid){ return !!(await wsPayee(env, sid)); }
// Where a legacy shop's "Inquire" button goes: an on-page contact form, else phone, else email ('' = no button).
function pubInquireHref(html){
  if (/\sid="contact-form"/.test(html)) return '#contact-form';
  if (/\sid="contact"/.test(html)) return '#contact';
  const t = (html.match(/href="(tel:[^"]+)"/) || [])[1]; if (t) return t.replace(/&amp;/g, '&');
  const m = (html.match(/href="(mailto:[^"]+)"/) || [])[1]; if (m) return m.replace(/&amp;/g, '&');
  return '';
}
// Multi-page aware. A legacy single-page site (no pubpages index) serves its home for ANY path - unchanged behavior.
// A multi-page site (pubpages index present) resolves pub:slug:path and 404s on unknown pages.
// Pages of a structured (v3) multi-page site, read from its published HTML.
function v3PagePaths(html){
  const out = []; const re = /<div class="ws-page[^"]*" data-path="([^"]*)" data-title="([^"]*)"/g; let m;
  while ((m = re.exec(html))) out.push({ path: m[1], title: m[2] });
  return out;
}
function htmlAttr(s){ return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); }
// Structured data on published pages: the business's JSON-LD (rendered by the engine) gets the site's canonical
// URL, and sub-pages add a BreadcrumbList (Home > Page). '<' stays escaped so it can never close the script tag.
function pubLdJson(o){ return '<script type="application/ld+json">' + JSON.stringify(o).replace(/</g, String.fromCharCode(92) + 'u003c') + '</scr' + 'ipt>'; }
function pubStructuredData(html, origin, page){
  try {
    const m = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    if (!m) return html;
    const ld = JSON.parse(m[1]);
    if (!ld || typeof ld !== 'object' || !/schema\.org/.test(String(ld['@context'] || ''))) return html;
    ld['@id'] = origin + '/#business'; ld.url = origin + '/';
    let extra = '';
    if (page && page.path) {
      const nm = String(page.title || '').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim() || pubTitleCase(page.path);
      extra = pubLdJson({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Home', item: origin + '/' }, { '@type': 'ListItem', position: 2, name: nm, item: origin + '/' + page.path }] });
    }
    return html.replace(m[0], function(){ return pubLdJson(ld) + extra; });
  } catch(e){ return html; }
}
// Per-site sitemap.xml / robots.txt for published sites (served on the site's own host).
async function servePublishedMeta(slug, env, file, origin){
  if (!env || !env.KV) return null;
  const home = await env.KV.get('pub:' + slug);
  if (!home) return null;
  if (file === '/robots.txt') return new Response('User-agent: *\nAllow: /\nSitemap: ' + origin + '/sitemap.xml\n', { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } });
  let paths = v3PagePaths(home).map(function(p){ return p.path; });
  if (!paths.length) { try { const idx = JSON.parse((await env.KV.get('pubpages:' + slug)) || '[]'); paths = Array.isArray(idx) && idx.length ? idx : ['']; } catch(e){ paths = ['']; } }
  let upd = ''; try { const m = JSON.parse((await env.KV.get('pubmeta:' + slug)) || '{}'); if (m.updated) upd = new Date(m.updated).toISOString().slice(0, 10); } catch(e){}
  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + paths.map(function(p){ return '  <url><loc>' + origin + '/' + htmlAttr(p) + '</loc>' + (upd ? '<lastmod>' + upd + '</lastmod>' : '') + '</url>'; }).join('\n') + '\n</urlset>\n';
  return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } });
}
// opts.base: how page links start ('/' on the site's own host, '/s/<slug>/' on websprout.app)
// opts.origin: the canonical origin (subdomain or custom domain)
async function servePublished(slug, env, path, opts){
  if (!env || !env.KV) return null;
  opts = opts || {};
  const base = opts.base || '/';
  const origin = opts.origin || ('https://' + slug + '.websprout.app');
  const home = await env.KV.get('pub:' + slug);
  if (!home) return null;
  let html = home;
  let pg = normalizePagePath(path);
  if (pg === 'index.html' || pg === 'index.htm') pg = '';
  // Which paths exist: every page of a structured (v3) multi-page site; the indexed pages of an older
  // multi-page site; only home for a single-page site. Anything else: owner redirect (301), else a 404.
  const v3pages = v3PagePaths(home);
  let idxPages = null;
  if (v3pages.length <= 1) { try { const idx = await env.KV.get('pubpages:' + slug); if (idx) { const a = JSON.parse(idx); if (Array.isArray(a)) idxPages = a; } } catch(e){} }
  const known = function(p){ return v3pages.length > 1 ? v3pages.some(function(x){ return x.path === p; }) : (p === '' || !!(idxPages && idxPages.indexOf(p) > -1)); };
  if (!known(pg)) {
    const to = pubRedirectTarget(home, pg, known);
    if (to !== null) return new Response(null, { status: 301, headers: { 'Location': base + to, 'Cache-Control': 'public, max-age=300' } });
    // Missing files (favicon.ico, old image links...) get a plain 404; pages get the site's own branded one.
    if (/\.[a-z0-9]{2,5}$/i.test(pg) && !/\.html?$/i.test(pg)) return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    let nf = wsFixCss(pubBranded404(home, base));
    let nb404 = false; try { const m = await env.KV.get('pubmeta:' + slug); if (m) nb404 = !!JSON.parse(m).nobadge; } catch(e){}
    return new Response(nb404 ? nf : withBadge(nf), { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex' } });
  }
  // Structured multi-page sites: every page gets its own real address (/about, /contact...) so search
  // engines can index each one. The page's own content is served; links between pages become real paths.
  let v3target = null;
  if (v3pages.length > 1) {
    v3target = v3pages.find(function(p){ return p.path === pg; }) || null;
    html = html.replace(/window\.__wsInitPath=("(?:[^"\\]|\\.)*");/g, '');
    const boot = '<script>window.__wsInitPath=' + JSON.stringify(v3target.path) + ';(function(){var h=location.hash||"";if(/^#\\/[a-z0-9-]*$/.test(h)&&h.slice(2)!==window.__wsInitPath){location.replace(' + JSON.stringify(base) + '+h.slice(2));}})();</scr' + 'ipt>';
    html = html.replace(/<head>/i, '<head>' + boot);
  } else if (pg && idxPages) {
    html = (await env.KV.get('pub:' + slug + ':' + pg)) || home;
  }
  html = wsFixCss(html);
  html = pubStructuredData(html, origin, v3target || (pg ? { path: pg, title: '' } : null));
  try{var _ne=html.indexOf('</nav>'),_he=html.indexOf('</header>'),_bd=-1;if(_ne>=0)_bd=_ne+6;if(_he>=0&&_he+9>_bd)_bd=_he+9;if(_bd>0&&html.slice(0,_bd).indexOf('<!--WS_PRODUCTS-->')>-1){html=html.slice(0,_bd).split('<!--WS_PRODUCTS-->').join('')+html.slice(_bd);if(html.indexOf('<!--WS_PRODUCTS-->')<0){var _ps='<section id="shop" style="padding:64px 24px"><div style="max-width:1100px;margin:0 auto"><h2 style="text-align:center;margin:0 0 28px;font-size:2rem">Shop</h2><!--WS_PRODUCTS--></div></section>';var _pbi=html.lastIndexOf('</body>');html=_pbi>-1?(html.slice(0,_pbi)+_ps+html.slice(_pbi)):(html+_ps);}}}catch(e){}
  if (html.indexOf('<!--WS_PRODUCTS-->') > -1) {
    try {
      let _sid = ''; const _m0 = await env.KV.get('pubmeta:' + slug); if (_m0) { try { _sid = (JSON.parse(_m0).siteId) || ''; } catch(e){} }
      let _prods = []; if (_sid) { const _pr = await env.KV.get('products:' + _sid); if (_pr) { try { _prods = JSON.parse(_pr); } catch(e){} } }
      const _ckEnabled = await pubCanCheckout(env, _sid);
      html = html.split('<!--WS_PRODUCTS-->').join(renderProductGrid(_prods, _sid, _ckEnabled, pubInquireHref(html)));
      if (_ckEnabled && _prods.length) { try { var _cartHtml = cartInjection(_prods, _sid); var _bi = html.lastIndexOf('</body>'); if (_bi > -1) { html = html.slice(0,_bi) + _cartHtml + html.slice(_bi); } else { html += _cartHtml; } } catch(e){} }
    } catch(e){}
  }
  // Preserve structured products and their name-based checkout alongside the editor catalog.
  if(html.includes('data-wsshop') && !html.includes('window.wsPrintBuy=') && env.PRINTIFY_SITE){
    const meta=JSON.parse(await env.KV.get('pubmeta:'+slug)||'{}');
    if(meta.siteId===env.PRINTIFY_SITE){
      const list=JSON.parse(await env.KV.get('products:'+meta.siteId)||'[]');
      if(list.some(p=>p.pf)){
        const enabled=await pubCanCheckout(env,meta.siteId);
        const extra=renderProductGrid(list,meta.siteId,enabled,pubInquireHref(html));
        html=html.replace(/(<section [^>]*data-wsshop[^>]*>[\s\S]*?)<\/section>/,(_,start)=>start+extra+'</section>');
        if(enabled) html=html.replace('</body>',()=>cartInjection(list,meta.siteId)+'</body>');
      }
    }
  }
  // Structured (engine) shops: when the site cannot take payments right now, hide Add to cart and the cart and
  // show "Ask about this" instead (the engine's CSS keys off body.ws-nopay).
  if (html.indexOf('data-wsshop') > -1) {
    try {
      let _sid2 = ''; const _m2 = await env.KV.get('pubmeta:' + slug); if (_m2) { try { _sid2 = (JSON.parse(_m2).siteId) || ''; } catch(e){} }
      if (!(await pubCanCheckout(env, _sid2))) html = html.replace(/<body class="/, '<body class="ws-nopay ');
    } catch(e){}
  }
  html = wsTurnstileInject(html, env);
  // Google Maps Embed API key (optional; restrict it by referrer to the Embed API): the page turns "Get directions" into a map.
  { const _mk = String(env.GOOGLE_MAPS_EMBED_KEY || '').trim(); if (_mk && /^[A-Za-z0-9_-]{20,60}$/.test(_mk)) html = html.replace(/<head([^>]*)>/i, function(m){ return m + '<meta name="ws-maps-key" content="' + htmlAttr(_mk) + '">'; }); }
  let nobadge = false; try { const m = await env.KV.get('pubmeta:' + slug); if (m) nobadge = !!JSON.parse(m).nobadge; } catch(e){}
  const resp = new Response(nobadge ? html : withBadge(html), { headers: { 'Content-Type':'text/html; charset=utf-8', 'X-Robots-Tag':'all' } });
  if (!v3target) return resp;
  const t = v3target;
  const brand = ((html.match(/<title>([^<]*)<\/title>/) || [])[1] || '').split('|')[0].trim().replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>') || pubTitleCase(slug);
  const canon = origin + '/' + t.path;
  const pageTitle = String(t.title || '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim() || pubTitleCase(t.path);
  return new HTMLRewriter()
    .on('div.ws-page', { element(el){ if ((el.getAttribute('data-path') || '') !== t.path) el.remove(); else el.setAttribute('class', String(el.getAttribute('class') || 'ws-page').replace(/(^|\s)on(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim() + ' on'); } })
    .on('a[href^="#/"]', { element(el){ el.setAttribute('href', base + (el.getAttribute('href') || '#/').slice(2)); } })
    .on('title', { element(el){ if (t.path) el.setInnerContent([pageTitle, brand].filter(Boolean).join(' | '), { html: false }); } })
    .on('meta[property="og:url"]', { element(el){ el.setAttribute('content', canon); } })
    .on('head', { element(el){ el.append('<link rel="canonical" href="' + htmlAttr(canon) + '">', { html: true }); } })
    .transform(resp);
}

async function doPublish(request, env){
  // Analytics: the router logs 'publish' after a successful response (wsAfter in 40-router.js).
  try {
    if (!env.KV) return fail('Publishing storage is not configured');
    const b = await request.json();
    if (!b.html || !b.siteId || !b.key) return fail('Missing data');
    if (!(await siteKeyOk(b.siteId, b.key, env))) return new Response(JSON.stringify({ error:'Invalid key' }), { status:403, headers:{'Content-Type':'application/json'} });
    // Publishing needs a signed-in account (the editor already asks for one). Enforced here too, so nobody can put an
    // anonymous page (e.g. phishing) on a websprout.app address by calling this endpoint directly. Once a site has an
    // owner, only that account (or the admin) can publish it.
    const _pubSess = await getSession(request, env);
    const _pubEmail = String((_pubSess && _pubSess.email) || '').toLowerCase();
    if (!_pubEmail) return new Response(JSON.stringify({ error:'Sign in to publish your site.', signin:true }), { status:401, headers:{'Content-Type':'application/json'} });
    try {
      const _owner = String((await env.KV.get('siteowner:' + b.siteId)) || '').toLowerCase();
      if (_owner && _owner !== _pubEmail && _pubEmail !== SUPPORT_EMAIL.toLowerCase()) return new Response(JSON.stringify({ error:'This site belongs to another account. Sign in with that account to publish it.', signin:true }), { status:403, headers:{'Content-Type':'application/json'} });
    } catch(e){}
    // Limits per account: plenty for real editing, but nobody can hammer the content check (each changed page costs
    // an AI review) or flood the service.
    if (!(await wsRate(env, 'pubrl:h:' + _pubEmail + ':' + Math.floor(Date.now() / 3600000), 40, 3700)) || !(await wsRate(env, 'pubrl:d:' + _pubEmail + ':' + new Date().toISOString().slice(0, 10), 200, 90000)))
      return new Response(JSON.stringify({ error:'You’ve published a lot in a short time. Please wait a little and try again.' }), { status:429, headers:{'Content-Type':'application/json'} });
    const slug = slugify(b.slug || '');
    if (slug.length < 3) return fail('Pick a name with at least 3 letters/numbers');
    if (RESERVED_SLUGS.indexOf(slug) > -1) return fail('That name is reserved — choose another');
    const existing = await env.KV.get('pubmeta:' + slug);
    if (existing){ let _eo = null; try { _eo = JSON.parse(existing).siteId; } catch(e){} if (_eo !== b.siteId) return fail('That name is already taken — try another'); }
    if (b.html.length > 4*1024*1024) return fail('Site is too large to publish');
    let _pro = false; try { const _s = await getSession(request, env); if (_s) { const _u = JSON.parse(await env.KV.get('user:' + _s.email) || '{}'); _pro = !!(_u && _u.plan === 'pro'); } } catch(e){}
    try { const _ps2 = await getSession(request, env); const _po = !!(_ps2 && ((_ps2.email||'').toLowerCase()===SUPPORT_EMAIL.toLowerCase())); if (!_pro && !_po) b.pages = null; } catch(e){}
    // Content check (53-moderation.js): nothing obscene, vulgar, NSFW, hateful or scammy goes live under our name.
    if (await wsModBlocked(env, b.siteId, _pubEmail)) return new Response(JSON.stringify({ error:'This site can\u2019t be published on Websprout. Contact support if you think this is a mistake.', moderation:true }), { status:403, headers:{'Content-Type':'application/json'} });
    {
      const _mv = await wsModCheck(env, { name: siteNameFromHtml(b.html), slug: slug, pages: [b.html].concat(Array.isArray(b.pages) ? b.pages.map(function(p){ return p && p.html; }) : []) });
      if (_mv.status === 'block') { await wsModQueue(env, slug, b.siteId, _mv, { email: _pubEmail, refused: true }); return new Response(JSON.stringify({ error: wsModMessage(_mv.category), moderation:true }), { status:422, headers:{'Content-Type':'application/json'} }); }
      // The month's content-check budget is used up: a brand-new site waits instead of going live unchecked (sites
      // already live can still update; they were checked before). The owner hears about it once a day to raise
      // MOD_MONTHLY_CAP. A Gemini outage or timeout (reason 'error') does not block anyone.
      if (_mv.status === 'unchecked' && _mv.reason === 'cap' && !existing && !(await env.KV.get('slugof:' + b.siteId))) {
        try { const _ak = 'modcapalert:' + new Date().toISOString().slice(0, 10); if (!(await env.KV.get(_ak))) { await env.KV.put(_ak, '1', { expirationTtl: 90000 }); if (await wsMailCapOk(env, 'owneralert')) await wsSendMail(env, { from: 'Websprout <hello@websprout.app>', to: [SUPPORT_EMAIL], subject: 'Action needed: content-check budget used up', html: '<p>The monthly budget for AI content checks (MOD_MONTHLY_CAP) is used up, so <b>new sites can’t publish</b> until next month. Sites already live can still update.</p><p>To fix it now, raise MOD_MONTHLY_CAP in Cloudflare (Workers &rarr; websprout &rarr; Settings &rarr; Variables).</p>' }); } } catch(e){}
        return new Response(JSON.stringify({ error:'We can’t publish new sites for a few minutes. Your site is saved; please try again a little later.' }), { status:503, headers:{'Content-Type':'application/json'} });
      }
      if (_mv.status === 'unchecked' && _mv.reason !== 'nokey' && _mv.reason !== 'off') await wsModQueue(env, slug, b.siteId, _mv, { email: _pubEmail });
    }
    // Capture leads through Websprout's own backend: point every form at our endpoint AND inject a
    // tiny handler that submits via fetch + shows an inline thank-you (no third party, no raw JSON page).
    const prep = (html) => {
     let pubHtml = html;
     try {
      const formAction = 'https://websprout.app/api/form/' + b.siteId;
      pubHtml = html.replace(/<form\b([^>]*)>/gi, function(m, attrs){
        // The service-area ZIP checker runs in the page and never submits anywhere: drop any action so it can't post off-site.
        if (/\sdata-sa-check\b/i.test(attrs)) return '<form' + attrs.replace(/\s(?:action|formaction)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '') + '>';
        let a = attrs;
        if (/\saction\s*=/i.test(a)) a = a.replace(/\saction\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/i, ' action="' + formAction + '"');
        else a = ' action="' + formAction + '"' + a;
        if (!/\smethod\s*=/i.test(a)) a = a + ' method="POST"';
        return '<form' + a + '>';
      });
      const formJS = "<scr"+"ipt>(function(){var EP=" + JSON.stringify(formAction) + ";function r(fn){if(document.readyState!=='loading')fn();else document.addEventListener('DOMContentLoaded',fn);}r(function(){var fs=document.getElementsByTagName('form');Array.prototype.slice.call(fs).forEach(function(f){if(f.hasAttribute('data-wsform')||f.hasAttribute('data-sa-check'))return;f.addEventListener('submit',function(e){e.preventDefault();var b=f.querySelector('[type=submit],button');var o=b?b.textContent:'';if(b){b.disabled=true;b.textContent='Sending\u2026';}fetch(EP,{method:'POST',body:new FormData(f)}).then(d).catch(d);function d(){var n=document.createElement('div');n.textContent='\u2713 Thanks! Your message was sent \u2014 we\u2019ll be in touch soon.';n.setAttribute('style','padding:15px 18px;margin-top:14px;background:#16a34a;color:#fff;border-radius:10px;font-weight:700;font-family:inherit;text-align:center');f.reset();if(b){b.disabled=false;b.textContent=o;}f.parentNode.insertBefore(n,f.nextSibling);setTimeout(function(){if(n.parentNode)n.parentNode.removeChild(n);},9000);}});});});})();</scr"+"ipt>";
      const errJS = "<scr"+"ipt>window.addEventListener('error',function(ev){try{fetch('https://websprout.app/api/clientlog',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({msg:(ev&&ev.message)||'error',src:(ev&&ev.filename)||'',line:(ev&&ev.lineno)||0,where:'published',url:location.href}),keepalive:true}).catch(function(){});}catch(e){}});window.addEventListener('unhandledrejection',function(ev){try{var r=ev&&ev.reason;fetch('https://websprout.app/api/clientlog',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({msg:'Unhandled promise: '+String((r&&r.message)||r||'').slice(0,300),stack:String((r&&r.stack)||'').slice(0,600),where:'published',url:location.href}),keepalive:true}).catch(function(){});}catch(e){}});</scr"+"ipt>";
      pubHtml = pubHtml.replace(/href="\[Pay Link:[^\]]*\]"/g, 'href="#"');
      if (pubHtml.indexOf('</body>') > -1) pubHtml = pubHtml.replace('</body>', formJS + errJS + '</body>'); else pubHtml = pubHtml + formJS + errJS;
    } catch(e){ pubHtml = html; } return pubHtml; };
    // Default the lead-notification email to the owner's account email (only if not already set); a signed-in publisher
    // holding the key becomes the site's recorded owner if it has none yet.
    try { const _s2 = await getSession(request, env); if (_s2 && _s2.email) { await wsSetSiteOwner(env, b.siteId, _s2.email); const _cur = await env.KV.get('notify:' + b.siteId); if (!_cur) await env.KV.put('notify:' + b.siteId, _s2.email); } } catch(e){}
    // Multi-page if b.pages provided, else single home page (backward compatible).
    var _pages = (Array.isArray(b.pages) && b.pages.length) ? b.pages.slice() : [{ path:'', html: b.html }];
    if (!_pages.some(function(p){ return normalizePagePath(p.path)===''; })) _pages.unshift({ path:'', html: b.html });
    var _paths = [];
    for (var _i=0; _i<_pages.length; _i++){
      var _pg = _pages[_i]; var _pp = normalizePagePath(_pg.path); var _h = (_pg.html||'');
      if (!_h) continue;
      if (_h.length > 4*1024*1024) return fail('A page is too large to publish');
      // The editor bakes in whichever page the owner was viewing; the published home must open on Home.
      if (!_pp) _h = _h.replace(/window\.__wsInitPath=("(?:[^"\\]|\\.)*");/g, function(m, v){ return v === '""' ? m : 'window.__wsInitPath="";'; });
      await env.KV.put(_pp ? ('pub:' + slug + ':' + _pp) : ('pub:' + slug), prep(_h));
      if (_paths.indexOf(_pp)===-1) _paths.push(_pp);
    }
    // Drop sub-pages from a previous publish that are no longer present.
    try { var _oldIdx = await env.KV.get('pubpages:' + slug); if (_oldIdx){ var _old = JSON.parse(_oldIdx); if (Array.isArray(_old)){ for (var _j=0;_j<_old.length;_j++){ var _op=_old[_j]; if (_op && _paths.indexOf(_op)===-1) { try { await env.KV.delete('pub:' + slug + ':' + _op); } catch(e){} } } } } } catch(e){}
    // Multi-page sites get an index; single-page sites have none (preserves legacy serving).
    if (_paths.length > 1) await env.KV.put('pubpages:' + slug, JSON.stringify(_paths));
    else { try { await env.KV.delete('pubpages:' + slug); } catch(e){} }
    await env.KV.put('pubmeta:' + slug, JSON.stringify(Object.assign({ siteId: b.siteId, updated: Date.now(), nobadge: _pro, pages: _paths, name: siteNameFromHtml(b.html) }, (_pro || _pubEmail === SUPPORT_EMAIL.toLowerCase()) ? {} : { proOff: true })));
    // Structured shops: keep the published products (name, price) server-side so checkout charges these prices,
    // never whatever a visitor's browser sends.
    try {
      if (b.site && typeof b.site === 'object') {
        const _prods = [];
        // site.pages is the source of truth whenever present (even one page); site.sections only for legacy sites.
        const _pgs = (Array.isArray(b.site.pages) && b.site.pages.length) ? b.site.pages : null;
        const _secs = _pgs ? [].concat.apply([], _pgs.map(function(p){ return (p && p.sections) || []; })) : (Array.isArray(b.site.sections) ? b.site.sections : []);
        const _seen = new Set();
        _secs.forEach(function(s){ if (s && !s.hidden && s.type === 'products' && Array.isArray(s.items) && !_seen.has(s.id)) { _seen.add(s.id); s.items.forEach(function(it){ if (it && it.name && _prods.length < 200) _prods.push({ name: String(it.name).slice(0, 120), price: String(it.price || '').slice(0, 40), desc: String(it.desc || '').slice(0, 200) }); }); } });
        if (_prods.length) await env.KV.put('v3products:' + b.siteId, JSON.stringify(_prods)); else await env.KV.delete('v3products:' + b.siteId);
      }
    } catch(e){}
    // Renamed (published under a new address): take the old address down and move the custom domain to the new one.
    try {
      const _prev = await env.KV.get('slugof:' + b.siteId);
      if (_prev && _prev !== slug) {
        let _pm = null; try { _pm = JSON.parse((await env.KV.get('pubmeta:' + _prev)) || 'null'); } catch(e){}
        if (_pm && _pm.siteId === b.siteId) {
          try { const _oi = JSON.parse((await env.KV.get('pubpages:' + _prev)) || '[]'); if (Array.isArray(_oi)) for (const _op of _oi) if (_op) await env.KV.delete('pub:' + _prev + ':' + _op); } catch(e){}
          await env.KV.delete('pubpages:' + _prev); await env.KV.delete('pub:' + _prev); await env.KV.delete('pubmeta:' + _prev); try { await env.KV.delete('featured:' + _prev); } catch(e){}
        }
        const _dh = await env.KV.get('domainof:' + b.siteId);
        if (_dh) for (const _h of [_dh, 'www.' + _dh]) { if ((await env.KV.get('domain:' + _h)) === _prev) await env.KV.put('domain:' + _h, slug); }
      }
    } catch(e){}
    try { await env.KV.put('slugof:' + b.siteId, slug); } catch(e){}
    // Which sites each account has published (so plan changes can update all of them: badge, custom domain).
    try { const _pk = 'pubby:' + _pubEmail; let _pl = []; try { _pl = JSON.parse((await env.KV.get(_pk)) || '[]'); } catch(e){} if (!Array.isArray(_pl)) _pl = []; if (_pl.indexOf(b.siteId) < 0) { _pl.push(b.siteId); await env.KV.put(_pk, JSON.stringify(_pl.slice(-200))); } } catch(e){}
    return succeed({ ok:true, slug: slug, url: 'https://' + slug + '.websprout.app', pathUrl: 'https://websprout.app/s/' + slug, nobadge: _pro, pages: _paths });
  } catch(e){ return wsErr(e); }
}

async function doUnpublish(request, env){
  try {
    if (!env.KV) return fail('KV not configured');
    const b = await request.json();
    if (!b.slug || !b.siteId || !b.key) return fail('Missing data');
    if (!(await siteKeyOk(b.siteId, b.key, env))) return new Response(JSON.stringify({ error:'Invalid key' }), { status:403, headers:{'Content-Type':'application/json'} });
    b.slug = slugify(b.slug);
    const m = await env.KV.get('pubmeta:' + b.slug);
    if (!m) return fail('That site is not published');
    let _owner = ''; try { _owner = JSON.parse(m).siteId; } catch(e){}
    if (_owner !== b.siteId) return fail('Not your site');
    try { var _idx = await env.KV.get('pubpages:' + b.slug); if (_idx){ var _arr = JSON.parse(_idx); if (Array.isArray(_arr)){ for (var _k=0;_k<_arr.length;_k++){ var _p=_arr[_k]; if (_p) { try { await env.KV.delete('pub:' + b.slug + ':' + _p); } catch(e){} } } } } } catch(e){}
    try { await env.KV.delete('pubpages:' + b.slug); } catch(e){}
    await env.KV.delete('pub:' + b.slug); await env.KV.delete('pubmeta:' + b.slug); try { await env.KV.delete('slugof:' + b.siteId); } catch(e){}
    try { await wsDropDomain(env, b.siteId, b.slug); } catch(e){}
    try { await env.KV.delete('featured:' + b.slug); } catch(e){}
    return succeed({ ok:true });
  } catch(e){ return wsErr(e); }
}

async function doSlugCheck(request, env){
  try {
    const url = new URL(request.url);
    const slug = slugify(url.searchParams.get('slug') || '');
    const sid = url.searchParams.get('siteId') || '';
    if (slug.length < 3) return succeed({ available:false, slug:slug, reason:'too short' });
    if (RESERVED_SLUGS.indexOf(slug) > -1) return succeed({ available:false, slug:slug, reason:'reserved' });
    if (wsModSlugProblem(slug)) return succeed({ available:false, slug:slug, reason:'reserved' });
    if (!env.KV) return succeed({ available:true, slug:slug });
    const existing = await env.KV.get('pubmeta:' + slug);
    let avail = !existing;
    if (existing && sid){ try { if (JSON.parse(existing).siteId === sid) avail = true; } catch(e){} }
    return succeed({ available: avail, slug: slug });
  } catch(e){ return wsErr(e); }
}

async function doDomainCheck(request, env){
  try {
    const url = new URL(request.url);
    const domain = (url.searchParams.get('domain') || '').trim().toLowerCase().replace(/^https?:\/\//,'').replace(/\/.*$/,'');
    const aff = env.GODADDY_AFFILIATE || '';
    const buyUrl = aff ? aff : ('https://www.godaddy.com/domainsearch/find?domainToCheck=' + encodeURIComponent(domain));
    if (!domain || domain.indexOf('.') === -1) return succeed({ ok:false, buyUrl: buyUrl });
    if (env.GODADDY_KEY && env.GODADDY_SECRET){
      try {
        const r = await fetch('https://api.godaddy.com/v1/domains/available?domain=' + encodeURIComponent(domain), { headers: { 'Authorization': 'sso-key ' + env.GODADDY_KEY + ':' + env.GODADDY_SECRET, 'Accept':'application/json' }, signal: AbortSignal.timeout(8000) });
        const d = await r.json();
        return succeed({ ok:true, domain: domain, available: (typeof d.available === 'boolean' ? d.available : null), price: d.price ? (d.price/1000000) : null, buyUrl: buyUrl });
      } catch(e){ return succeed({ ok:true, domain: domain, available: null, buyUrl: buyUrl }); }
    }
    return succeed({ ok:true, domain: domain, available: null, buyUrl: buyUrl });
  } catch(e){ return wsErr(e); }
}

// ── Custom domains ──
// 1. The owner proves they control the domain with a TXT record (_websprout.<domain> = ws-verify=<token>).
//    The token is tied to this site and domain, so nobody can claim a domain they do not control.
// 2. Once verified, the domain is mapped to the site and (when CF_API_TOKEN + CF_ZONE_ID are set) registered
//    as a Cloudflare for SaaS custom hostname so HTTPS is issued automatically.
// 3. The owner points www (or the root, if their DNS supports it) at DOMAIN_TARGET with a CNAME.
const DOMAIN_TARGET = 'sites.websprout.app';
async function domainToken(siteId, host, env){
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(wsSecret(env)), { name:'HMAC', hash:'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode('domain|' + siteId + '|' + host));
  return Array.from(new Uint8Array(sig)).map(function(b){ return b.toString(16).padStart(2, '0'); }).join('').slice(0, 32);
}
async function dnsLookup(name, type){
  try {
    const r = await fetch('https://cloudflare-dns.com/dns-query?name=' + encodeURIComponent(name) + '&type=' + type, { headers:{ 'accept':'application/dns-json' } });
    const j = await r.json();
    return ((j && j.Answer) || []).map(function(a){ return String(a.data || '').replace(/^"|"$/g, '').replace(/"\s*"/g, '').replace(/\.$/, '').toLowerCase(); });
  } catch(e){ return []; }
}
function normalizeHost(d){ return String(d || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[\/?#].*$/, '').replace(/\.$/, '').replace(/^www\./, ''); }
async function cfAddHostname(env, hostname){
  if (!env.CF_API_TOKEN || !env.CF_ZONE_ID) return { configured:false };
  try {
    const r = await fetch('https://api.cloudflare.com/client/v4/zones/' + env.CF_ZONE_ID + '/custom_hostnames', { method:'POST', headers:{ 'Authorization':'Bearer ' + env.CF_API_TOKEN, 'Content-Type':'application/json' }, body: JSON.stringify({ hostname: hostname, ssl:{ method:'http', type:'dv' } }) });
    const j = await r.json();
    if (j && j.success) return { configured:true, ok:true, status: (j.result && j.result.status) || 'pending' };
    const dup = ((j && j.errors) || []).some(function(e){ return e && (e.code === 1406 || /already exists/i.test(e.message || '')); });
    return { configured:true, ok:dup, status: dup ? 'exists' : 'error', error: dup ? '' : (((j && j.errors) || [])[0] || {}).message || 'Cloudflare error' };
  } catch(e){ try { console.error('cf hostname add failed', (e && e.message) || e); } catch(_){} return { configured:true, ok:false, status:'error', error:'Cloudflare error' }; }
}
// Mirror of cfAddHostname: remove a custom hostname from Cloudflare for SaaS. Failures are logged, never fatal.
async function cfRemoveHostname(env, hostname){
  if (!env.CF_API_TOKEN || !env.CF_ZONE_ID || !hostname) return;
  try {
    const base = 'https://api.cloudflare.com/client/v4/zones/' + env.CF_ZONE_ID + '/custom_hostnames', h = { 'Authorization':'Bearer ' + env.CF_API_TOKEN, 'Content-Type':'application/json' };
    const r = await fetch(base + '?hostname=' + encodeURIComponent(hostname), { headers: h });
    const j = await r.json();
    for (const it of ((j && j.result) || [])) { if (it && it.id && it.hostname === hostname) { const d = await fetch(base + '/' + encodeURIComponent(it.id), { method:'DELETE', headers: h }); if (!d.ok) console.error('cf hostname delete failed', hostname, d.status); } }
  } catch(e){ try { console.error('cf hostname delete failed', hostname, (e && e.message) || e); } catch(_){} }
}
// A site's custom domain stops pointing anywhere: mappings (only those still aimed at this site's slug) and Cloudflare hostnames go.
async function wsDropDomain(env, siteId, slug){
  if (!env || !env.KV || !siteId) return;
  const host = await env.KV.get('domainof:' + siteId);
  if (!host) return;
  for (const h of [host, 'www.' + host]) { try { const cur = await env.KV.get('domain:' + h); if (cur && (!slug || cur === slug)) await env.KV.delete('domain:' + h); } catch(e){} }
  await cfRemoveHostname(env, 'www.' + host); await cfRemoveHostname(env, host);
  try { await env.KV.delete('domainof:' + siteId); } catch(e){}
}
async function doConnectDomain(request, env){
  try {
    if (!env.KV) return fail('KV not configured');
    const b = await request.json();
    if (!b.domain || !b.slug || !b.siteId || !b.key) return fail('Missing data');
    let _dpro = false; try { const _ds = await getSession(request, env); if (_ds) { const _du = JSON.parse((await env.KV.get('user:' + (_ds.email||'').toLowerCase())) || '{}'); _dpro = !!(_du && _du.plan === 'pro') || ((_ds.email||'').toLowerCase() === SUPPORT_EMAIL.toLowerCase()); } } catch(e){}
    if (!_dpro) return fail('Custom domains are a Pro feature.');
    if (!(await siteKeyOk(b.siteId, b.key, env))) return new Response(JSON.stringify({ error:'Invalid key' }), { status:403, headers:{'Content-Type':'application/json'} });
    const slug = slugify(b.slug);
    const m = await env.KV.get('pubmeta:' + slug);
    if (!m) return fail('Publish your site first, then connect the domain');
    let _own = ''; try { _own = JSON.parse(m).siteId; } catch(e){}
    if (_own !== b.siteId) return fail('Not your site');
    const host = normalizeHost(b.domain);
    if (host.indexOf('.') === -1 || !/^[a-z0-9.-]+$/.test(host) || /(^|\.)websprout\.app$/.test(host) || host.length > 200) return fail('Enter a valid domain, like yourbusiness.com');
    const token = await domainToken(b.siteId, host, env);
    const txtName = '_websprout.' + host, txtValue = 'ws-verify=' + token;
    const txt = await dnsLookup(txtName, 'TXT');
    const verified = txt.indexOf(txtValue) > -1;
    const steps = { txtName: txtName, txtHost: '_websprout', txtValue: txtValue, cnameHost: 'www', cnameTarget: DOMAIN_TARGET };
    if (!verified) return succeed({ ok:true, verified:false, host: host, steps: steps });
    // Verified: this owner controls the domain, so it may replace any earlier (unverified or stale) mapping.
    try { const _old = await env.KV.get('domainof:' + b.siteId); if (_old && _old !== host) await wsDropDomain(env, b.siteId); } catch(e){}
    await env.KV.put('domain:' + host, slug);
    await env.KV.put('domain:www.' + host, slug);
    await env.KV.put('domainof:' + b.siteId, host);
    const cfA = await cfAddHostname(env, 'www.' + host);
    const cfB = await cfAddHostname(env, host);
    const www = await dnsLookup('www.' + host, 'CNAME');
    const pointed = www.indexOf(DOMAIN_TARGET) > -1;
    if (!cfA.configured) { try { if (env.RESEND_API_KEY) await wsResend(env, { method:'POST', headers:{ 'Authorization':'Bearer ' + env.RESEND_API_KEY, 'Content-Type':'application/json' }, body: JSON.stringify({ from:'Websprout <hello@websprout.app>', to:[SUPPORT_EMAIL], subject:'Custom domain to finish: ' + host, html:'<p>' + host + ' was verified for ' + slug + '.websprout.app. Add it as a Cloudflare for SaaS custom hostname (or set CF_API_TOKEN + CF_ZONE_ID to automate this).</p>' }) }); } catch(e){} }
    return succeed({ ok:true, verified:true, host: host, pointed: pointed, https: cfA.configured ? (cfA.ok ? 'pending' : 'error') : 'manual', httpsError: cfA.error || '', steps: steps, url: 'https://www.' + host });
  } catch(e){ return wsErr(e); }
}
