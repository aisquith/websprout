// ── Site ownership ──
// siteowner:<siteId> = the account that first saved, claimed or published the site while signed in with its key.
// Payouts, "can take payments", review management and owner alerts follow this record, never the editable notify address.
async function wsAccountHasSite(env, email, siteId){
  if (!email || !siteId || !env || !env.KV) return false;
  let list = []; try { list = JSON.parse((await env.KV.get('usersites:' + email)) || '[]'); } catch(e){}
  if (!Array.isArray(list)) return false;
  for (const it of list){ if (it && it.siteId === siteId) { try { return await siteKeyOk(siteId, it.key, env); } catch(e){ return false; } } }
  return false;
}
async function wsSiteOwner(env, siteId){
  if (!siteId || !env || !env.KV) return '';
  try {
    const o = await env.KV.get('siteowner:' + siteId); if (o) return o;
    // Sites from before ownership records: the notify address counts only if that account holds the site (with its key).
    const n = ((await env.KV.get('notify:' + siteId)) || '').trim().toLowerCase();
    if (n && await wsAccountHasSite(env, n, siteId)) { await env.KV.put('siteowner:' + siteId, n); return n; }
  } catch(e){}
  return '';
}
async function wsSetSiteOwner(env, siteId, email){
  if (!siteId || !email || !env || !env.KV) return;
  try { if (!(await env.KV.get('siteowner:' + siteId))) await env.KV.put('siteowner:' + siteId, String(email).toLowerCase()); } catch(e){}
}
// Apply (pro=true) or remove (pro=false) Pro features on every published site the account owns.
async function wsPlanSites(env, email, pro){
  if (!env || !env.KV || !email) return 0;
  const em = String(email).toLowerCase();
  if (em === SUPPORT_EMAIL.toLowerCase()) return 0;
  let list = []; try { list = JSON.parse((await env.KV.get('usersites:' + em)) || '[]'); } catch(e){}
  const ids = new Set((Array.isArray(list) ? list : []).map(function(it){ return it && it.siteId; }).filter(Boolean));
  try { const pl = JSON.parse((await env.KV.get('pubby:' + em)) || '[]'); if (Array.isArray(pl)) pl.forEach(function(x){ if (x) ids.add(x); }); } catch(e){}
  let n = 0;
  for (const sid of ids) {
    try {
      const owner = String((await env.KV.get('siteowner:' + sid)) || '').toLowerCase();
      if (owner && owner !== em) continue;
      const slug = await env.KV.get('slugof:' + sid); if (!slug) continue;
      const m = JSON.parse((await env.KV.get('pubmeta:' + slug)) || 'null'); if (!m || m.siteId !== sid) continue;
      if (pro) { m.nobadge = true; delete m.proOff; } else { m.nobadge = false; m.proOff = true; }
      await env.KV.put('pubmeta:' + slug, JSON.stringify(m)); n++;
    } catch(e){}
  }
  return n;
}
async function wsPlanOf(env, email){ try{ const u=JSON.parse((await env.KV.get('user:'+String(email).toLowerCase()))||'{}'); return u.plan||'free'; }catch(e){ return ''; } }
// Is this subscription still live? Out-of-order events (a late invoice.paid after customer.subscription.deleted) must
// not re-grant Pro: a "dead" marker from the delete wins, and when Stripe is reachable its current status decides.
async function wsSubLive(env, sub){
  if (!sub) return true;
  try { if (await env.KV.get('subdead:' + sub)) return false; } catch(e){}
  const sk = (env.STRIPE_SECRET_KEY || '').trim(); if (!sk) return true;
  try { const r = await fetch('https://api.stripe.com/v1/subscriptions/' + encodeURIComponent(sub), { headers:{ 'Authorization':'Bearer ' + sk } }); if (!r.ok) return true; const j = await r.json(); return ['active', 'trialing', 'past_due'].indexOf(String(j && j.status)) > -1; } catch(e){ return true; }
}
// One free trial per card, too: a new email with a card that already had a trial doesn't get another. Stripe gives
// each card a fingerprint (the same for every customer using that card). If the card trialed before under another
// email, the new trial is cancelled before any charge and the customer is told they can subscribe without a trial.
// Returns true when the trial was cancelled.
async function wsTrialCardCheck(env, sub, email){
  const sk = (env.STRIPE_SECRET_KEY || '').trim();
  if (!sk || !sub || !env.KV || env.WS_TEST_MODE === '1') return false;
  try {
    const r = await fetch('https://api.stripe.com/v1/subscriptions/' + encodeURIComponent(sub) + '?expand[]=default_payment_method', { headers:{ 'Authorization':'Bearer ' + sk } });
    if (!r.ok) return false;
    const j = await r.json();
    if (!j || j.status !== 'trialing') return false;
    const fp = j.default_payment_method && j.default_payment_method.card && j.default_payment_method.card.fingerprint;
    if (!fp) return false;
    const me = (await wsTrialKey(email)).slice(-24);
    const k = 'trialcard:' + String(fp).replace(/[^A-Za-z0-9]/g, '').slice(0, 40);
    const prev = await env.KV.get(k);
    if (!prev || prev === me) { await env.KV.put(k, me); return false; }
    const c = await fetch('https://api.stripe.com/v1/subscriptions/' + encodeURIComponent(sub), { method:'DELETE', headers:{ 'Authorization':'Bearer ' + sk } });
    if (!c.ok) return false;
    try { await env.KV.put(await wsTrialKey(email), '1'); const u = JSON.parse((await env.KV.get('user:' + email)) || '{}'); if (u && u.email) { u.trialUsed = true; await env.KV.put('user:' + email, JSON.stringify(u)); } } catch(e){}
    try { if (await wsMailCapOk(env, 'billing')) await wsSendMail(env, { from:'Websprout <hello@websprout.app>', reply_to:'support@websprout.app', to:[email], subject:'About your Websprout Pro free trial',
      html:'<div style="font-family:-apple-system,Segoe UI,Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#222;font-size:15px;line-height:1.55"><p style="margin:0 0 14px">Thanks for trying Websprout Pro.</p><p style="margin:0 0 14px">The card you used has already had a Websprout free trial, and the free trial is one per person, so we cancelled this new trial. <b>You were not charged.</b></p><p style="margin:0 0 14px">You can still get Pro right away (without a trial) from <b>Settings &rarr; Go Pro</b> at <a href="https://websprout.app" style="color:#2d7a3a">websprout.app</a>.</p><p style="margin:0">Questions? Just reply to this email.</p><p style="margin:14px 0 0">The Websprout team</p></div>',
      text:'Thanks for trying Websprout Pro. The card you used has already had a Websprout free trial, and the free trial is one per person, so we cancelled this new trial. You were not charged. You can still get Pro right away (without a trial) from Settings > Go Pro at https://websprout.app. Questions? Just reply to this email. - The Websprout team' }); } catch(e){}
    return true;
  } catch(e){ return false; }
}
// Confirmation after checkout (auto-renewal laws): what they signed up for, when the first charge happens, that it
// renews monthly until cancelled, and how to cancel. Sent once per subscription; also marks the trial as used.
async function wsSendProWelcome(env, email, session){
  const sub = String((session && session.subscription) || '');
  const em = String(email).toLowerCase();
  if (sub) { if (await env.KV.get('prowelcome:' + sub)) return; await env.KV.put('prowelcome:' + sub, '1', { expirationTtl: 400*86400 }); }
  let trialEnd = 0, amount = WS_PRO_PRICE;
  const sk = (env.STRIPE_SECRET_KEY || '').trim();
  if (sk && sub && env.WS_TEST_MODE !== '1') {
    try { const r = await fetch('https://api.stripe.com/v1/subscriptions/' + encodeURIComponent(sub), { headers:{ 'Authorization':'Bearer ' + sk } }); if (r.ok) { const j = await r.json(); trialEnd = (parseInt(j.trial_end, 10) || 0) * 1000; const ua = j.items && j.items.data && j.items.data[0] && j.items.data[0].price && j.items.data[0].price.unit_amount; if (ua) amount = ua / 100; } } catch(e){}
  }
  if (!trialEnd && !(session && session.amount_total)) trialEnd = Date.now() + 7*86400000;
  try { const u = JSON.parse((await env.KV.get('user:' + em)) || '{}'); if (u && u.email) { u.trialUsed = true; await env.KV.put('user:' + em, JSON.stringify(u)); } } catch(e){}
  try { await env.KV.put(await wsTrialKey(em), '1'); } catch(e){}
  const price = '$' + (Math.round(amount * 100) / 100).toFixed(amount % 1 ? 2 : 0) + '/month';
  const when = trialEnd ? new Date(trialEnd).toLocaleDateString('en-US', { year:'numeric', month:'long', day:'numeric', timeZone:'UTC' }) : '';
  const lines = trialEnd
    ? ['Your 7-day free trial of Websprout Pro has started. You have not been charged.', 'On <b>' + when + '</b> your card will be charged <b>' + price + '</b>, and Pro will then renew automatically every month until you cancel.']
    : ['Your Websprout Pro subscription has started at <b>' + price + '</b>.', 'It renews automatically every month until you cancel.'];
  const html = '<div style="font-family:-apple-system,Segoe UI,Arial,sans-serif;max-width:560px;margin:0 auto;color:#222">'
    + '<div style="background:#0f1a0d;padding:22px;text-align:center"><span style="color:#fff;font-size:20px;font-weight:800">\uD83C\uDF31 Welcome to Websprout Pro</span></div>'
    + '<div style="padding:26px;font-size:15px;line-height:1.7">' + lines.map(function(l){ return '<p style="margin:0 0 12px">' + l + '</p>'; }).join('')
    + '<p style="margin:0 0 12px"><b>How to cancel:</b> sign in at <a href="https://websprout.app" style="color:#2d7a3a">websprout.app</a>, open <b>Settings \u2192 Manage billing &amp; cancel plan</b>, and click Cancel. ' + (trialEnd ? 'Cancel before ' + when + ' and you won\u2019t be charged at all. ' : '') + 'You can also reply to this email and we\u2019ll cancel it for you.</p>'
    + '<p style="margin:0 0 12px">Pro includes: no Websprout badge, your own domain, the built-in store and code download.</p>'
    + '<p style="margin:0;font-size:13px;color:#777">Terms: <a href="https://websprout.app/terms" style="color:#777">websprout.app/terms</a></p></div></div>';
  if (!(await wsMailCapOk(env, 'billing'))) return;
  await wsSendMail(env, { from:'Websprout <hello@websprout.app>', reply_to:'support@websprout.app', to:[em], subject: trialEnd ? 'Your Websprout Pro free trial has started (first charge ' + when + ')' : 'Your Websprout Pro subscription has started', html: html });
}
async function doStripeWebhook(request, env){
  const raw = await request.text();
  const secrets = [env.STRIPE_WEBHOOK_SECRET, env.STRIPE_WEBHOOK_SECRET_TEST].filter(Boolean);
  if(!secrets.length) return new Response('webhook not configured', { status:503 });
  const sig = request.headers.get('stripe-signature');
  let okSig = false;
  for(const sec of secrets){ if(await verifyStripeSig(raw, sig, sec)){ okSig = true; break; } }
  if(!okSig) return new Response('bad signature', { status:400 });
  let ev={}; try{ ev=JSON.parse(raw); }catch(e){ return new Response('bad json', { status:400 }); }
  const done = new Response('{"received":true}', { headers:{ 'Content-Type':'application/json' } });
  // With a live Stripe key, test-mode events (card 4242) never change a real account.
  if (ev.livemode === false && /^(sk|rk)_live_/.test(String(env.STRIPE_SECRET_KEY || '').trim())) return done;
  if(ev.data?.object?.metadata?.pf_order){
    if(ev.livemode!==false) return done;
    if(!await verifyStripeSig(raw,sig,env.STRIPE_WEBHOOK_SECRET_TEST)) return new Response('bad signature',{status:400});
    return pfPaid(env,ev,ev.data.object);
  }
  // Stripe retries and may deliver an event twice: handle each event id once (remembered for 3 days).
  const evId = String(ev.id || '').slice(0, 100);
  // The event is marked handled only after it succeeds; on an error we answer 500 so Stripe retries it (every step is
  // safe to repeat).
  try{ if(evId && env.KV && await env.KV.get('stripeev:' + evId)) return done; }catch(e){}
  const markDone = async function(){ try{ if(evId && env.KV) await env.KV.put('stripeev:' + evId, '1', { expirationTtl: 3*86400 }); }catch(e){} };
  try{
    const obj=(ev.data&&ev.data.object)||{};
    const cust=obj.customer||'';
    const created = parseInt(ev.created, 10) || 0;
    // Per subscription, ignore events older than the newest one already applied.
    const subId = ev.type==='checkout.session.completed' ? '' : String((ev.type||'').indexOf('customer.subscription.')===0 ? (obj.id||'') : (obj.subscription||''));
    if(subId && created && env.KV){ const last = parseInt((await env.KV.get('subts:' + subId)) || '0', 10) || 0; if(created < last) return done; await env.KV.put('subts:' + subId, String(created), { expirationTtl: 400*86400 }); }
    if(ev.type==='checkout.session.completed'){
      if(obj.mode!=='subscription') return done;
      // The account comes ONLY from the opaque reference our server created for the signed-in user (POST /billing/checkout),
      // never from an email typed at checkout.
      const ref = String(obj.client_reference_id || (obj.metadata && obj.metadata.ws_ref) || '');
      const email = /^wsp_[a-f0-9]{32}$/.test(ref) ? ((await env.KV.get('proref:' + ref)) || '').toLowerCase() : '';
      if(!email){
        const typed = String((obj.customer_details && obj.customer_details.email) || obj.customer_email || '').slice(0, 120);
        try{ console.warn('stripe: checkout ' + evId + ' has no valid account reference; Pro not granted'); await env.KV.put('prounmatched:' + evId, JSON.stringify({ ts: Date.now(), customer: cust, sub: obj.subscription || '', ref: ref.slice(0, 80), typed: typed }), { expirationTtl: 90*86400 }); }catch(e){}
        // Someone paid but we can't tell which account: tell the owner right away so they can grant Pro by hand.
        try{ if(await wsMailCapOk(env, 'owneralert')) await wsSendMail(env, { from: 'Websprout <hello@websprout.app>', to: [SUPPORT_EMAIL], subject: 'Action needed: a Pro payment is not linked to an account',
          html: '<p>A customer paid for Pro but the payment could not be matched to a Websprout account, so Pro was <b>not</b> turned on automatically.</p><p>Email typed at checkout: <b>' + escHtml(typed || '(none)') + '</b><br>Stripe customer: ' + escHtml(cust || '(none)') + '<br>Subscription: ' + escHtml(obj.subscription || '(none)') + '</p><p>Find their account in Admin &gt; Customers and use <b>Give Pro</b>, or refund them in Stripe. These also show in Admin &gt; Revenue.</p>' }); }catch(e){}
        await markDone();
        return done;
      }
      // Stripe can deliver this event late (or retry it) after the subscription was already cancelled: only a live
      // subscription turns Pro on. With STRIPE_PRO_PRICE set, it must also be the Pro price, not some other product.
      if(obj.subscription){
        if(!(await wsSubLive(env, obj.subscription))){ await markDone(); return done; }
        const _pp = String(env.STRIPE_PRO_PRICE || '').trim(), _sk = String(env.STRIPE_SECRET_KEY || '').trim();
        if(_pp && _sk){ try{ const _r = await fetch('https://api.stripe.com/v1/subscriptions/' + encodeURIComponent(obj.subscription), { headers:{ 'Authorization':'Bearer ' + _sk } }); if(_r.ok){ const _j = await _r.json(); const _ids = ((_j.items && _j.items.data) || []).map(function(it){ return it && it.price && it.price.id; }).filter(Boolean); if(_ids.length && _ids.indexOf(_pp) === -1){ try{ console.warn('stripe: checkout ' + evId + ' is not the Pro price; Pro not granted'); }catch(e){} await markDone(); return done; } } }catch(e){} }
      }
      if(obj.subscription && await wsTrialCardCheck(env, obj.subscription, email)){ await markDone(); return done; }
      await setUserPlan(env, email, 'pro', cust, obj.subscription||'');
      try{ await wsSendProWelcome(env, email, obj); }catch(e){ try{ console.error('pro welcome', (e && e.message) || e); }catch(_){} }
      try{ await logEvent(request, env, 'pro_start', { email: email, server: true, dedupe: ev.id, props:{ amount: obj.amount_total || 0 } }); }catch(e){}
      _wsUsers = null;
    } else if((ev.type==='invoice.paid'||ev.type==='invoice.payment_succeeded') && obj.subscription){
      const em=cust?await env.KV.get('stripecust:'+cust):'';
      if(em && await wsSubLive(env, obj.subscription)) await setUserPlan(env, em, 'pro', cust, obj.subscription||'');
    } else if(ev.type==='customer.subscription.deleted'){
      try{ if(obj.id) await env.KV.put('subdead:' + obj.id, '1', { expirationTtl: 400*86400 }); }catch(e){}
      const em=cust?await env.KV.get('stripecust:'+cust):'';
      if(em){ let _cur=''; try{ _cur=(JSON.parse((await env.KV.get('user:'+em.toLowerCase()))||'{}').stripeSub)||''; }catch(e){}
        // Only the subscription the account is on can end its Pro (an old, replaced subscription ending changes nothing).
        if(!_cur || !obj.id || _cur===obj.id){ const was=await wsPlanOf(env, em); await setUserPlan(env, em, 'free', cust, ''); if(was==='pro') try{ await logEvent(request, env, 'pro_cancel', { email: em, server: true, dedupe: ev.id, props:{ reason: String((obj.cancellation_details&&(obj.cancellation_details.feedback||obj.cancellation_details.reason))||'').slice(0,40) } }); }catch(e){} } }
    } else if(ev.type==='customer.subscription.updated'){
      const st=obj.status||''; const em=cust?await env.KV.get('stripecust:'+cust):'';
      let now=(st==='active'||st==='trialing'||st==='past_due')?'pro':'free';
      if(now==='pro' && obj.id){ try{ if(await env.KV.get('subdead:' + obj.id)) now='free'; }catch(e){} }
      if(em){ const was=await wsPlanOf(env, em); await setUserPlan(env, em, now, cust, obj.id||'');
        try{ if(was==='pro'&&now==='free') await logEvent(request, env, 'pro_cancel', { email: em, server: true, dedupe: ev.id, props:{ status: st } });
          const pa=(ev.data&&ev.data.previous_attributes)||{}; if(obj.cancel_at_period_end===true&&pa.cancel_at_period_end===false) await logEvent(request, env, 'pro_cancel_scheduled', { email: em, server: true, dedupe: ev.id }); }catch(e){} }
    } else if(ev.type==='invoice.payment_failed'){
      const em=cust?await env.KV.get('stripecust:'+cust):'';
      try{ await logEvent(request, env, 'payment_failed', { email: em||'', server: true, dedupe: ev.id, props:{ amount: obj.amount_due || 0, attempt: obj.attempt_count || 0 } }); }catch(e){}
    }
    _wsUsers = null;
  }catch(e){
    try{ console.error('stripe webhook', (e && e.stack) || e); }catch(_){}
    return new Response('{"error":"temporary failure, please retry"}', { status:500, headers:{ 'Content-Type':'application/json' } });
  }
  await markDone();
  return done;
}

// ── Saved sites: let users return and keep editing ──
async function doSave(request, env){
  try {
    if (!env.KV) return fail('KV not configured');
    const b = await request.json();
    if (!b.siteId || !b.key || !b.html) return fail('Missing data');
    if (!(await siteKeyOk(b.siteId, b.key, env))) return new Response(JSON.stringify({ error:'Invalid key' }), { status:403, headers:{'Content-Type':'application/json'} });
    if (b.html.length > 4*1024*1024) return fail('Site too large');
    // Autosave runs every 12 seconds at most, so 600 an hour per site is far above real use; it only stops a script
    // from writing gigabytes. Forced history snapshots (the restore button) are limited to 30 a day.
    if (!(await wsRate(env, 'saverl:' + b.siteId + ':' + Math.floor(Date.now() / 3600000), 600, 3700))) return new Response(JSON.stringify({ error:'Too many saves. Please wait a minute.' }), { status:429, headers:{'Content-Type':'application/json'} });
    if (b.snapshot === true && !(await wsRate(env, 'snaprl:' + b.siteId + ':' + new Date().toISOString().slice(0,10), 30, 90000))) b.snapshot = false;
    var _dft ={ html: b.html, name: (b.name||'My site').slice(0,90), ts: Date.now() };
    if (b.site && typeof b.site === 'object' && Array.isArray(b.site.sections)) { try { const _sj = JSON.stringify(b.site); if (_sj.length <= 6*1024*1024) _dft.site = b.site; } catch(e){} }
    else { try { const _prev = JSON.parse((await env.KV.get('draft:' + b.siteId)) || 'null'); if (_prev && _prev.site && !('site' in b)) _dft.site = _prev.site; } catch(e){} }
    if (Array.isArray(b.pages) && b.pages.length > 1) {
      var _pgs = b.pages.slice(0,12).map(function(p){ return { path: String(p.path||''), title: String(p.title||'').slice(0,60), html: String(p.html||'') }; });
      var _tot = 0; for (var _pi=0; _pi<_pgs.length; _pi++) _tot += _pgs[_pi].html.length;
      if (_tot <= 12*1024*1024) _dft.pages = _pgs;
    }
    await env.KV.put('draft:' + b.siteId, JSON.stringify(_dft), { expirationTtl: 60*60*24*365 });
    // Version history: keep a snapshot at most every 10 minutes (30 newest, 60 days each).
    try {
      const _last = parseInt((await env.KV.get('verlast:' + b.siteId)) || '0', 10) || 0;
      if (Date.now() - _last > 10*60*1000 || b.snapshot === true) {
        const _ts = Date.now();
        await env.KV.put('ver:' + b.siteId + ':' + _ts, JSON.stringify(_dft), { expirationTtl: 60*60*24*60, metadata: { name: _dft.name, size: _dft.html.length, label: b.snapshot === true ? String(b.label || 'Saved before restore').slice(0, 60) : '' } });
        await env.KV.put('verlast:' + b.siteId, String(_ts), { expirationTtl: 60*60*24*60 });
        const _vs = await kvAllKeys(env, 'ver:' + b.siteId + ':', 2);
        if (_vs.length > 30) { const _old = _vs.map(function(k){ return k.name; }).sort().slice(0, _vs.length - 30); for (const k of _old) await env.KV.delete(k); }
      }
    } catch(e){}
    try {
      const s = await getSession(request, env);
      wsTouchSites(request, env, s && s.email, [b.siteId]);
      if (s && s.email) {
        await wsSetSiteOwner(env, b.siteId, s.email);
        const lk = 'usersites:' + s.email;
        let list = []; try { list = JSON.parse(await env.KV.get(lk) || '[]'); } catch(e){}
        let found = false;
        for (let i=0;i<list.length;i++){ if(list[i].siteId===b.siteId){ list[i].name=(b.name||list[i].name); list[i].key=b.key; list[i].ts=Date.now(); found=true; break; } }
        if(!found) list.push({ siteId:b.siteId, key:b.key, name:(b.name||'My site'), ts:Date.now() });
        list.sort(function(a,c){ return (c.ts||0)-(a.ts||0); });
        if(list.length>100) list=list.slice(0,100);
        await env.KV.put(lk, JSON.stringify(list));
      }
    } catch(e){}
    return succeed({ ok:true });
  } catch(e){ return wsErr(e); }
}
async function doVersions(request, env){
  try {
    if (!env.KV) return fail('KV not configured');
    const url = new URL(request.url);
    const site = url.searchParams.get('site') || '', key = url.searchParams.get('key') || '', ts = url.searchParams.get('ts') || '';
    if (!site || !(await siteKeyOk(site, key, env))) return new Response(JSON.stringify({ error:'Invalid key' }), { status:403, headers:{'Content-Type':'application/json'} });
    if (ts) {
      if (!/^[0-9]{10,16}$/.test(ts)) return fail('Bad version');
      const v = await env.KV.get('ver:' + site + ':' + ts);
      if (!v) return fail('That version is no longer available');
      return new Response(v, { headers:{ 'Content-Type':'application/json', 'Cache-Control':'no-store' } });
    }
    const keys = await kvAllKeys(env, 'ver:' + site + ':', 2);
    const list = keys.map(function(k){ const t = parseInt(k.name.split(':')[2], 10) || 0; const m = k.metadata || {}; return { ts: t, name: m.name || '', size: m.size || 0, label: m.label || '' }; }).sort(function(a, b){ return b.ts - a.ts; });
    return succeed({ versions: list });
  } catch(e){ return wsErr(e); }
}
async function doMySites(request, env){
  const s = await getSession(request, env);
  if (!s || !s.email) return succeed({ auth:false, sites:[] });
  let list = []; try { list = JSON.parse(await env.KV.get('usersites:'+s.email) || '[]'); } catch(e){}
  return succeed({ auth:true, sites:list });
}
async function doMySitesClaim(request, env){
  try {
    const s = await getSession(request, env);
    if (!s || !s.email) return fail('Not signed in');
    const b = await request.json();
    if (!Array.isArray(b.sites)) return succeed({ ok:true });
    b.sites = b.sites.slice(0, 100);
    const lk = 'usersites:'+s.email;
    let list = []; try { list = JSON.parse(await env.KV.get(lk) || '[]'); } catch(e){}
    const map = Object.create(null); list.forEach(function(p){ map[p.siteId]=p; });
    for (const it of b.sites){
      if (!it || !it.siteId || !it.key) continue;
      if (typeof it.siteId !== 'string' || !/^[A-Za-z0-9_-]{4,40}$/.test(it.siteId)) continue;
      if (!(await siteKeyOk(it.siteId, it.key, env))) continue;
      await wsSetSiteOwner(env, it.siteId, s.email);
      const ex = map[it.siteId];
      if (!ex || (it.ts||0) > (ex.ts||0)) map[it.siteId] = { siteId:it.siteId, key:it.key, name:wsClean(it.name||'My site').slice(0,90), ts:(Math.min(+it.ts||0, Date.now())||Date.now()) };
    }
    let merged = Object.keys(map).map(function(k){ return map[k]; });
    merged.sort(function(a,c){ return (c.ts||0)-(a.ts||0); });
    if (merged.length>100) merged = merged.slice(0,100);
    await env.KV.put(lk, JSON.stringify(merged));
    wsTouchSites(request, env, s.email, b.sites.filter(function(it){ return it && map[it.siteId] && map[it.siteId].key === it.key; }).map(function(it){ return it.siteId; }));
    return succeed({ ok:true, count:merged.length });
  } catch(e){ return wsErr(e); }
}
async function doMySitesDelete(request, env){
  try {
    const s = await getSession(request, env);
    if (!s || !s.email) return succeed({ ok:true });
    const b = await request.json();
    if (!b.siteId) return fail('Missing siteId');
    const lk = 'usersites:'+s.email;
    let list = []; try { list = JSON.parse(await env.KV.get(lk) || '[]'); } catch(e){}
    list = list.filter(function(x){ return x.siteId !== b.siteId; });
    await env.KV.put(lk, JSON.stringify(list));
    return succeed({ ok:true });
  } catch(e){ return wsErr(e); }
}

async function doBillingPortal(request, env){
  const sess = await getSession(request, env);
  if(!sess || !sess.email) return fail('Please sign in.');
  const sk = (env.STRIPE_SECRET_KEY||'').trim();
  if(!sk) return fail('Billing is not set up yet.');
  const eml = (sess.email||'').toLowerCase();
  let u={}; try{ u = JSON.parse(await env.KV.get('user:'+eml) || '{}'); }catch(e){}
  const cust = u && u.stripeCustomer;
  if(!cust) return fail('No paid subscription is attached to this account. If this seems wrong, email support@websprout.app.');
  try{
    const origin = new URL(request.url).origin;
    const params = 'customer='+encodeURIComponent(cust)+'&return_url='+encodeURIComponent(origin+'/');
    const r = await fetch('https://api.stripe.com/v1/billing_portal/sessions', { method:'POST', headers:{ 'Authorization':'Bearer '+sk, 'Content-Type':'application/x-www-form-urlencoded' }, body: params });
    const j = await r.json();
    if(j && j.url) return succeed({ url: j.url });
    return fail((j && j.error && j.error.message) || 'Could not open the billing portal.');
  }catch(e){ return fail('Could not reach Stripe. Please try again.'); }
}

async function doAccountExport(request, env){
  const sess = await getSession(request, env);
  if(!sess || !sess.email) return fail('Please sign in.');
  if(!env.KV) return fail('Storage not configured.');
  const em = sess.email; const eml = (em||'').toLowerCase();
  async function gj(k){ try{ const v=await env.KV.get(k); return v?JSON.parse(v):null; }catch(e){ return null; } }
  async function gt(k){ try{ return await env.KV.get(k); }catch(e){ return null; } }
  const out = { format:'websprout-data-export-v1', exportedAt:new Date().toISOString(), email: em, account:null, usage:{}, sites:[], invoices:[] };
  out.account = (await gj('user:'+eml)) || (await gj('user:'+em));
  out.usage.generations = parseInt((await gt('gencount:'+eml)) || (await gt('gencount:'+em)) || '0', 10) || 0;
  out.usage.sitesPublished = parseInt((await gt('bcount:'+eml)) || (await gt('bcount:'+em)) || '0', 10) || 0;
  try{ const inv = await env.KV.list({ prefix:'invoice:'+eml+':', limit:1000 }); for(const k of inv.keys){ const v=await gj(k.name); if(v) out.invoices.push(v); } }catch(e){}
  let list=[]; try{ list = JSON.parse((await gt('usersites:'+em)) || (await gt('usersites:'+eml)) || '[]'); }catch(e){}
  for(const it of list){
    const sid = it && it.siteId; if(!sid) continue;
    const site = { siteId:sid, name:(it.name||''), savedAt:(it.ts||null) };
    site.draft = await gj('draft:'+sid);
    site.products = await gj('products:'+sid);
    site.leadsNotifyEmail = await gt('notify:'+sid);
    const slug = await gt('slugof:'+sid);
    if(slug){
      site.publishedSlug = slug;
      site.publishedMeta = await gj('pubmeta:'+slug);
      site.publishedHtml = await gt('pub:'+slug);
      const paths = await gj('pubpages:'+slug);
      if(Array.isArray(paths) && paths.length){ site.publishedPages={}; for(const p of paths){ site.publishedPages[p] = await gt('pub:'+slug+':'+p); } }
    }
    try{ const fl = await env.KV.list({ prefix:'form:'+sid+':', limit:1000 }); if(fl.keys.length){ site.leads=[]; for(const k of fl.keys){ const v=await gj(k.name); if(v) site.leads.push(v); } } }catch(e){}
    try{ const rl = await env.KV.list({ prefix:'review:'+sid+':', limit:1000 }); if(rl.keys.length){ site.reviews=[]; for(const k of rl.keys){ const v=await gj(k.name); if(v) site.reviews.push(v); } } }catch(e){}
    out.sites.push(site);
  }
  try{ out.activity=[]; let _c=undefined,_g=0; do{ const _r=await env.KV.list({ prefix:'evt:', cursor:_c, limit:1000 }); for(const _k of _r.keys){ if(_k.metadata && (_k.metadata.e||'')===eml) out.activity.push(_k.metadata); } _c=_r.list_complete?null:_r.cursor; _g++; }while(_c && _g<5 && out.activity.length<2000); }catch(e){}
  try{ const _db=await wsDb(env); if(_db){ const _r=await _db.prepare('SELECT ts, type, site_id, source, medium, campaign, country, device FROM events WHERE email = ? ORDER BY id DESC LIMIT 5000').bind(eml).all(); out.activity=(out.activity||[]).concat(_r.results||[]); } }catch(e){}
  return new Response(JSON.stringify(out, null, 2), { status:200, headers:{ 'Content-Type':'application/json; charset=utf-8', 'Content-Disposition':'attachment; filename="websprout-my-data.json"', 'Cache-Control':'no-store' } });
}

async function doAccountDelete(request, env){
  const sess = await getSession(request, env);
  if(!sess || !sess.email) return fail('Please sign in.');
  if(!env.KV) return fail('Storage not configured.');
  let body={}; try{ body = await request.json(); }catch(e){}
  if(((body && body.confirm)||'') !== 'DELETE') return fail('Type DELETE to confirm.');
  const em = sess.email; const eml = (em||'').toLowerCase();
  async function gt(k){ try{ return await env.KV.get(k); }catch(e){ return null; } }
  async function del(k){ try{ await env.KV.delete(k); }catch(e){} }
  async function delPrefix(prefix){ try{ let cur, g=0; do{ const r=await env.KV.list({ prefix, cursor:cur, limit:1000 }); for(const k of r.keys){ await env.KV.delete(k.name); } cur=r.list_complete?null:r.cursor; g++; }while(cur && g<25); }catch(e){} }
  // Stop billing first: cancel any Stripe subscription and unlink the customer so later webhooks can't recreate the account.
  try{
    const _u = JSON.parse((await gt('user:'+eml)) || '{}');
    const _sk = (env.STRIPE_SECRET_KEY||'').trim();
    if(_u.stripeSub && _sk){
      const _cr = await fetch('https://api.stripe.com/v1/subscriptions/'+encodeURIComponent(_u.stripeSub), { method:'DELETE', headers:{ 'Authorization':'Bearer '+_sk } });
      if(!_cr.ok && _cr.status !== 404){ return fail('We could not cancel your subscription automatically. Please cancel it in Billing first, or email support@websprout.app.'); }
    }
    if(_u.stripeCustomer) await del('stripecust:'+_u.stripeCustomer);
  }catch(e){}
  let _domKeys=[]; try{ _domKeys = await kvAllKeys(env, 'domain:', 10); }catch(e){}
  let list=[]; try{ list = JSON.parse((await gt('usersites:'+em)) || (await gt('usersites:'+eml)) || '[]'); }catch(e){}
  let n=0;
  for(const it of list){
    const sid = it && it.siteId; if(!sid) continue;
    const slug = await gt('slugof:'+sid);
    if(slug){
      try{ const paths=JSON.parse((await gt('pubpages:'+slug))||'[]'); for(const p of paths){ await del('pub:'+slug+':'+p); } }catch(e){}
      await del('pub:'+slug); await del('pubpages:'+slug); await del('pubmeta:'+slug); await del('slugof:'+sid); await del('featured:'+slug);
      for(const _dk of _domKeys){ try{ if((await gt(_dk.name))===slug) await del(_dk.name); }catch(e){} }
    }
    // Custom domain: drop the mappings and the Cloudflare hostnames so the domain cannot keep serving (or be re-pointed).
    try{ await wsDropDomain(env, sid); }catch(e){}
    await del('draft:'+sid); await del('products:'+sid); await del('v3products:'+sid); await del('notify:'+sid); await del('revnotify:'+sid); await del('reviewsPub:'+sid);
    await del('site:'+sid); await del('verlast:'+sid); await del('autoreply:'+sid); await del('slugof:'+sid);
    if(((await gt('siteowner:'+sid))||'')===eml) await del('siteowner:'+sid);
    await delPrefix('form:'+sid+':'); await delPrefix('review:'+sid+':'); await delPrefix('views:'+sid+':'); await delPrefix('ver:'+sid+':'); await delPrefix('arsent:'+sid+':'); await delPrefix('arcount:'+sid+':');
    n++;
  }
  await delPrefix('invoice:'+eml+':'); await delPrefix('invoice:'+em+':');
  try{ let _c=undefined,_g=0; do{ const _r=await env.KV.list({ prefix:'evt:', cursor:_c, limit:1000 }); for(const _k of _r.keys){ if(_k.metadata && (_k.metadata.e||'')===eml){ await del(_k.name); } } _c=_r.list_complete?null:_r.cursor; _g++; }while(_c && _g<6); }catch(e){}
  try{ const _db=await wsDb(env); if(_db){ await _db.batch([_db.prepare('DELETE FROM events WHERE email = ?').bind(eml), _db.prepare('UPDATE sites SET email = NULL WHERE email = ?').bind(eml), _db.prepare('DELETE FROM activity WHERE k = ?').bind('u:'+eml)]); } }catch(e){}
  try{ await logEvent(request, env, 'account_delete', { server: true, props:{ sites: n } }); }catch(e){}
  _wsUsers = null;
  await del('user:'+eml); await del('user:'+em);
  await del('gencount:'+eml); await del('gencount:'+em);
  await del('bcount:'+eml); await del('bcount:'+em);
  await del('usersites:'+em); await del('usersites:'+eml);
  await del('stripeconflict:'+eml);
  // Sign out everywhere: every session created before now is refused (sessions live 30 days).
  await wsRevokeSessions(env, eml);
  try{ await wsDropSessionCookie(request, env); }catch(e){}
  const _h=new Headers({ 'Content-Type':'application/json', 'Cache-Control':'no-store' }); clearSessionCookies().forEach(function(c){ _h.append('Set-Cookie', c); });
  return new Response(JSON.stringify({ ok:true, deletedSites:n }), { status:200, headers:_h });
}

async function doLoad(request, env){
  try {
    if (!env.KV) return fail('KV not configured');
    const url = new URL(request.url);
    const site = url.searchParams.get('site') || '';
    const key = url.searchParams.get('key') || '';
    if (!site) return fail('Missing site');
    if (!(await siteKeyOk(site, key, env))) return new Response(JSON.stringify({ error:'Invalid key' }), { status:403, headers:{'Content-Type':'application/json'} });
    const v = await env.KV.get('draft:' + site);
    if (!v) return fail('Not found');
    return new Response(v, { headers: { 'Content-Type':'application/json' } });
  } catch(e){ return wsErr(e); }
}

// Auto-detect the business type from the prompt and inject an industry-specific
// playbook so generated sites have the sections, forms, copy and tone that the
// niche actually needs. First match wins; returns '' for unrecognized types.
function pageNavBrief(pages, currentPath){
  var links = pages.map(function(pg){ return (pg.path===''?'/':'/'+pg.path)+' ('+pg.title+')'; }).join(', ');
  var cur=''; for (var i=0;i<pages.length;i++){ if(pages[i].path===(currentPath||'')){ cur=pages[i].title; break; } }
  return 'PAGES & NAV: this site has these pages and the nav bar MUST link to all of them with these EXACT hrefs: ' + links + '. Use real anchor hrefs (e.g. href="/about", href="/" for home) for cross-page links, NOT in-page #anchors. Mark the current page (' + (cur||'Home') + ') as the active nav item. The mobile menu must contain the same links.';
}

var PAGE_GEN_PROMPT = 'You are building ONE additional page of an existing multi-page website. You are given the complete HTML of the site home page as your design reference. Build the requested page so it clearly belongs to the SAME website.\n\nNON-NEGOTIABLE CONSISTENCY RULES:\n- Reuse the EXACT same <head>: the same fonts and Google Fonts links, the same full CSS style block (so colors, typography, spacing and components match precisely), and the same meta and viewport tags.\n- Reuse the EXACT same top nav bar and the same footer markup and styling as the home page, so they are identical across pages (only the active nav item changes).\n- Match the same color system, button shapes, corner radii, shadows and overall design personality. The new page must be visually indistinguishable in style from the home page.\n- Build BRAND-NEW main content between the nav and the footer that fits THIS page purpose. Do not copy the home page body content.\n- Output ONE complete standalone HTML document (from <!DOCTYPE html> through </html>) with everything inline, because it is served on its own URL.';

var PAGE_GEN_RULES = 'CRITICAL RULES (same standards as the rest of the site):\n1. CONTRAST: every text element must be readable against its exact background - white or near-white text on dark, dark text on light, never dark-on-dark or light-on-light.\n2. Do NOT use vh or viewport-height units for section heights - use px or %. You MAY use clamp() with vw for responsive font-size.\n3. Entrance and scroll-reveal animations must always animate from hidden TO fully visible - nothing stays hidden. Keep transitions under 0.8s.\n4. NO horizontal overflow: set box-sizing:border-box globally, never let anything be wider than the viewport, and wrap long text. Never use white-space:nowrap on multi-word text.\n5. Every button and link must do something real. Cross-page nav uses real hrefs like href="/about". In-page links may use #ids that exist on THIS page. The primary call to action points to the contact or shop page.\n6. If you include a hamburger or mobile menu, hide it on desktop and wire it with a few lines of JS to toggle a real menu of the page links.\n7. Keep the page tight and focused - roughly 250-450 lines. ALWAYS finish through </body></html>. A shorter complete page beats a long or truncated one.';
