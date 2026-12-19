// Dedicated staging Worker secret. Never accept shop credentials from the browser.
function wsPrintifyError(message, status) {
  return new Response(JSON.stringify({ error: message }), {
    status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
  });
}
function wsPrintifyProduct(p) {
  const title = typeof p?.title === 'string' ? p.title.trim().slice(0, 140) : '';
  const id = String(p?.id || '');
  if (!title || !/^[a-zA-Z0-9_-]{1,80}$/.test(id)) return null;
  const images = Array.isArray(p.images) ? p.images : [];
  const safe = i => typeof i?.src === 'string' && i.src.length <= 600 && /^https:\/\//i.test(i.src) && !/['"()\\\s<>]/.test(i.src);
  const img = images.find(i => i.is_default && safe(i)) || images.find(safe);
  const desc = typeof p.description === 'string'
    ? p.description.replace(/<[^>]{0,500}>/g, ' ').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 500) : '';
  return { id, name: title, img: img?.src || '', desc };
}
async function doPrintifyCatalog(request, env) {
  if (env.PRINTIFY_IMPORT_ENABLED !== '1') return wsPrintifyError('Printify catalog preview is not enabled.', 404);
  if (!env.KV) return wsPrintifyError('Storage unavailable.', 503);
  try {
    const raw = await request.text();
    if (raw.length > 8192) return wsPrintifyError('Printify request too large.', 413);
    let b;
    try { b = JSON.parse(raw); } catch (_) { return wsPrintifyError('Invalid JSON.', 400); }
    const site = typeof b?.siteId === 'string' ? b.siteId : '';
    const session = await getSession(request, env);
    const email = String(session?.email || '').toLowerCase();
    if (!/^[a-zA-Z0-9_-]{4,40}$/.test(site) || !email || !(await siteKeyOk(site, b.key, env))
       || String(await wsSiteOwner(env, site)).toLowerCase() !== email) {
      return wsPrintifyError('Sign in as the site owner to import products.', 403);
    }
    if (email !== SUPPORT_EMAIL.toLowerCase() && (await wsPlanOf(env, email)) !== 'pro') {
      return wsPrintifyError('The store is a Pro feature.', 403);
    }
    if(!pfEnabled(env,site)) return wsPrintifyError('No staging shop connected.',403);
    const token=env.PRINTIFY_TOKEN;
    if (!/^[A-Za-z0-9._~-]{16,4096}$/.test(token)) return wsPrintifyError('Enter a valid Printify API token.', 400);
    const shop = b.shop == null ? '' : String(b.shop);
    const page = b.page == null ? 1 : Number(b.page);
    if ((shop && !/^\d{1,16}$/.test(shop)) || !Number.isInteger(page) || page < 1 || page > 100000) {
      return wsPrintifyError('Invalid Printify shop or page.', 400);
    }
    if(shop && shop!==env.PRINTIFY_SHOP) return wsPrintifyError('Wrong shop.',403);
    const minute = Math.floor(Date.now() / 60000);
    if (!(await wsRate(env, 'printify-preview:' + email + ':' + minute, 180, 120))) {
      return wsPrintifyError('Too many catalog requests. Try again in a minute.', 429);
    }
    if(b.status===true){
      const {results}=await env.PF_DB.prepare("SELECT id,state,remote FROM pf_orders WHERE site=? AND shop=? AND session IS NOT NULL ORDER BY updated DESC LIMIT 20").bind(site,env.PRINTIFY_SHOP).all();
      return succeed({orders:results});
    }
    if(b.product) return await pfDetails(env,site,b.product);
    const path = shop ? '/shops/' + shop + '/products.json?page=' + page + '&limit=25' : '/shops.json';
    const response = await fetch('https://api.printify.com/v1' + path, {
      headers: { 'User-Agent':'Websprout/1', Authorization: 'Bearer ' + token, Accept: 'application/json' },
      redirect: 'error', signal: AbortSignal.timeout(9000)
    });
    if (response.status === 401 || response.status === 403) return wsPrintifyError('Printify rejected the token or its permissions.', 422);
    if (response.status === 429) return wsPrintifyError('Printify is rate-limiting requests. Try again shortly.', 429);
    if (!response.ok) return wsPrintifyError('Could not read this Printify shop.', 502);
    const data = await response.json();
    if (!shop) {
      if (!Array.isArray(data)) return wsPrintifyError('Unexpected Printify response.', 502);
      return succeed({ shops: data.filter(s=>String(s.id)===env.PRINTIFY_SHOP).flatMap(s => /^\d{1,16}$/.test(String(s?.id || '')) ?
        [{ id: String(s.id), name: String(s.title || 'Printify shop').slice(0, 140) }] : []) });
    }
    if (!Array.isArray(data?.data) || !Number.isSafeInteger(Number(data.last_page)) ||
        Number(data.last_page)<1 || (data.current_page!=null && Number(data.current_page)!==page)) return wsPrintifyError('Unexpected Printify response.', 502);
    return succeed({ items: data.data.map(wsPrintifyProduct).filter(Boolean),
      hasNext: Number(data.last_page) > page });
  } catch (_) {
    return wsPrintifyError('Could not load the Printify catalog. Try again.', 502);
  }
}

function pfEnabled(env, site) {
  return env.PRINTIFY_IMPORT_ENABLED === '1' && site === env.PRINTIFY_SITE &&
    /^\d{1,16}$/.test(env.PRINTIFY_SHOP) && env.PRINTIFY_TOKEN && env.PF_DB &&
    /^sk_test_/.test(env.STRIPE_SECRET_KEY) && env.STRIPE_WEBHOOK_SECRET_TEST;
}
async function pfRequest(env, path, body) {
  const r = await fetch('https://api.printify.com/v1/shops/' + env.PRINTIFY_SHOP + path, {
    headers: { Authorization:'Bearer '+env.PRINTIFY_TOKEN, 'User-Agent':'Websprout/1', 'Content-Type':'application/json' },
    method:body?'POST':'GET', body:body?JSON.stringify(body):undefined,
    redirect:'error', signal:AbortSignal.timeout(10000)
  });
  if(!r.ok) throw new Error('Printify '+r.status);
  return r.json();
}
async function pfReadProduct(env, id) {
  if(typeof id!=='string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(id)) return wsPrintifyError('Invalid product.',400);
  const path='/products/'+id;
  const p=await pfRequest(env,path+'.json');
  const fields=await pfRequest(env,path+'/personalization_options.json');
  if(p.id!==id || !Array.isArray(fields)) throw new Error('Invalid product');
  const variants=p.variants.filter(v=>v.is_enabled===true && v.is_available!==false &&
    Number.isSafeInteger(v.id) && v.id>0 && Number.isSafeInteger(v.price) && v.price>=50)
    .map(v=>({id:v.id,title:String(v.title),price:v.price}));
  if(!variants.length) return wsPrintifyError('No available priced variants for '+id,422);
  if(new Set(variants.map(v=>v.id)).size!==variants.length ||
     new Set(fields.map(f=>f.field_id)).size!==fields.length)
    return wsPrintifyError('Ambiguous variant or field identifiers. Check this product in Printify.',422);
  if(fields.some(f=>f.type!=='textbox' || typeof f.field_id!=='string' || !f.field_id.trim() || !Number.isSafeInteger(f.text_options?.character_limit) || f.text_options.character_limit<1))
    return wsPrintifyError('Cannot import '+id+'. Image uploads, unknown fields and text without a valid limit are unsupported.',422);
  return {id,shop:env.PRINTIFY_SHOP,variants,fields:fields.map(f=>({id:f.field_id,label:f.label||f.field_id,max:f.text_options.character_limit}))};
}
async function pfDetails(env, site, id) {
  const pf=await pfReadProduct(env,id);
  if(pf instanceof Response) return pf;
  await env.PF_DB.prepare('INSERT OR REPLACE INTO pf_catalog VALUES(?,?,?,?)').bind(site,pf.shop,id,JSON.stringify(pf)).run();
  return succeed({pf});
}
async function pfPrepare(env, site, account, pf, item) {
  if(!pfEnabled(env,site) || env.PRINTIFY_MANUAL_VERIFIED_SHOP!==pf.shop || pf.shop!==env.PRINTIFY_SHOP ||
     item.product!==pf.id || item.qty!==1 || !Array.isArray(item.answers) || item.answers.length!==pf.fields.length) return null;
  const variant=pf.variants.find(v=>v.id===item.variant);
  if(!variant || item.price!==variant.price) return null;
  const items=[];
  for(const [i,f] of pf.fields.entries()){
    const a=item.answers[i];
    if(a?.id!==f.id || typeof a.text!=='string' || !a.text.trim() || a.text.length>f.max) return null;
    items.push({field_id:f.id,type:'textbox',input:{text:a.text}});
  }
  // Even a formerly plain product may now require personalization. Never pay
  // against a stale price, disabled variant or changed field definition.
  const current=await pfReadProduct(env,pf.id);
  if(current instanceof Response ||
     JSON.stringify(current.fields)!==JSON.stringify(pf.fields) ||
     !current.variants.some(v=>v.id===variant.id && v.price===variant.price && v.title===variant.title)) return null;
  const line={product_id:pf.id,variant_id:variant.id,quantity:1};
  if(items.length){
    const config=await pfRequest(env,'/products/'+pf.id+'/personalization.json',{
      variant_id:variant.id,items,require_all_personalization_fields:true
    });
    if(!Array.isArray(config.warnings) || config.warnings.length || typeof config.personalisation_strategy!=='string' ||
       !config.personalisation_strategy.trim() || typeof config.personalisation_instructions!=='string' ||
       !config.personalisation_instructions.trim()) return null;
    line.personalisation={personalisation_strategy:config.personalisation_strategy,personalisation_instructions:config.personalisation_instructions};
  }
  const id=crypto.randomUUID();
  await env.PF_DB.prepare('INSERT INTO pf_orders(id,site,shop,account,amount,line) VALUES(?,?,?,?,?,?)')
    .bind(id,site,pf.shop,account,variant.price,JSON.stringify(line)).run();
  return {id,variant};
}
// Only called after Stripe signature verification. Never repeat an ambiguous POST.
async function pfPaid(env,ev,s){
  const ok=()=>new Response('ok');
  const retry=()=>new Response('Check pf_orders before replay',{status:503});
  if(!['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(ev.type) ||
     ev.livemode!==false || s.livemode!==false || s.payment_status!=='paid' || s.mode!=='payment' || s.currency!=='usd') return ok();
  try {
    const db=env.PF_DB, id=s.metadata.pf_order;
    const row=await db.prepare('SELECT * FROM pf_orders WHERE id=?').bind(id).first();
    if(!row || !pfEnabled(env,row.site) || row.shop!==env.PRINTIFY_SHOP || row.shop!==env.PRINTIFY_MANUAL_VERIFIED_SHOP ||
       !row.session || row.session!==s.id || row.account!==(ev.account||'') || row.amount!==s.amount_total) return retry();
    if(row.state==='sent') return ok();
    const ship=s.collected_information?.shipping_details || s.shipping_details;
    const a=ship?.address, email=s.customer_details?.email;
    // A paid session without usable shipping details needs operator attention.
    const review=async()=>{
      await db.prepare("UPDATE pf_orders SET state='review',updated=unixepoch() WHERE id=? AND state='pending'").bind(id).run();
      return retry();
    };
    if(!a?.line1 || !a.city || !a.state || !a.postal_code || a.country!=='US' || !email || !ship.name?.trim()) return review();
    const [first_name,...rest]=ship.name.trim().split(/\s+/);
    if(!rest.length) return review();
    const body={external_id:id,line_items:[JSON.parse(row.line)],shipping_method:1,send_shipping_notification:false,
      address_to:{first_name,last_name:rest.join(' '),email,phone:s.customer_details.phone||'',country:a.country,
        region:a.state,address1:a.line1,address2:a.line2||'',city:a.city,zip:a.postal_code}};
    const claim=await db.prepare("UPDATE pf_orders SET state='sending',updated=unixepoch() WHERE id=? AND state='pending'").bind(id).run();
    if(!claim.meta.changes) return retry();
    let remote;
    try{
      remote=await pfRequest(env,'/orders.json',body);
      if(!remote?.id) throw new Error('No receipt');
    }catch(e){
      const state=e.message==='Printify 429'?'pending':'review';
      await db.prepare('UPDATE pf_orders SET state=?,updated=unixepoch() WHERE id=?').bind(state,id).run();
      console.error('Printify order needs attention',id,state);
      return retry();
    }
    await db.prepare("UPDATE pf_orders SET state='sent',remote=?,updated=unixepoch() WHERE id=?").bind(remote.id,id).run();
    return ok();
  }catch(_){ return retry(); }
}

function pfForm(pf,i,esc,enabled){
  const options=pf.variants.map(v=>'<option value="'+v.id+'" data-price="'+v.price+'">'+esc(v.title)+' · $'+(v.price/100).toFixed(2)+'</option>').join('');
  const fields=pf.fields.map(f=>'<label>'+esc(f.label)+'<input required data-field="'+esc(f.id)+'" maxlength="'+f.max+'" style="display:block;width:100%;box-sizing:border-box"></label>').join('');
  return '<form style="display:grid;gap:10px" onsubmit="event.preventDefault();window.wsPrintBuy(this,'+i+')" data-product="'+esc(pf.id)+'"><label>Variant<select style="display:block;width:100%">'+options+'</select></label>'+fields+
    '<button class="wsp-buy" '+(enabled?'':'disabled')+'>Check out separately</button><span role="alert"></span></form>';
}
