function priceToCents(v){
  if (v == null) return 0;
  // The first number after a currency sign ("2 for $10" -> 10), else the first number ("$15 - $25" -> 15).
  var _s = String(v).replace(/(\d),(?=\d{3}\b)/g, '$1');
  var _c = _s.match(/[$£€]\s*(\d+(?:\.\d{1,2})?)/);
  var m = _c ? [_c[1]] : _s.match(/\d+(?:\.\d{1,2})?/);
  if (!m) return 0;
  var n = parseFloat(m[0]);
  if (!isFinite(n) || n <= 0) return 0;
  return Math.round(n * 100);
}
// Shown on the Stripe checkout page of every shop: who the seller is and how to reach them about returns and refunds
// (Stripe requires shops to show contact details and a refund policy before payment).
async function wsStoreSellerText(env, siteId, slug){
  let name = '', email = '';
  try { if (slug) { const m = JSON.parse((await env.KV.get('pubmeta:' + slug)) || '{}'); name = String(m.name || '').trim(); } } catch(e){}
  try { email = String((await env.KV.get('notify:' + siteId)) || (await env.KV.get('siteowner:' + siteId)) || '').trim(); } catch(e){}
  if (!/^[^\s@<>"]{1,64}@[^\s@<>"]{1,190}$/.test(email)) email = '';
  const t = 'Sold by ' + (name || 'this business') + ', not by Websprout. For questions, returns or refunds, contact the seller' + (email ? ' at ' + email : ' using the contact details on their website') + '. Refunds are handled by the seller under their own policy.';
  return '&custom_text[submit][message]=' + encodeURIComponent(t.slice(0, 1150));
}
async function doCheckout(request, env){
  var url = new URL(request.url);
  var siteId = (url.searchParams.get('site') || '').trim();
  var pIdx = parseInt(url.searchParams.get('p') || '-1', 10);
  function back(slug){ return slug ? ('https://' + slug + '.websprout.app/') : 'https://websprout.app/'; }
  function errPage(msg, slug){
    var b = back(slug);
    var h = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Checkout</title>'
      + '<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;max-width:460px;margin:80px auto;padding:0 22px;text-align:center;color:#1a1a1a">'
      + '<div style="font-size:2rem;margin-bottom:8px">\ud83d\uded2</div>'
      + '<h2 style="margin:0 0 10px;font-size:1.3rem">Checkout unavailable</h2>'
      + '<p style="opacity:.65;line-height:1.6">' + msg + '</p>'
      + '<p style="margin-top:24px"><a href="' + b + '" style="color:#2e7d32;font-weight:600;text-decoration:none">Back to the shop</a></p></div>';
    return new Response(h, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  }
  if (!env.KV) return errPage('Storage is not configured.', '');
  if (!siteId || pIdx < 0) return errPage('This product link is incomplete.', '');
  var sk = (env.STRIPE_SECRET_KEY || '').trim();
  if (!sk) return errPage('Payments are not configured yet.', '');
  var slug = ''; try { slug = (await env.KV.get('slugof:' + siteId)) || ''; } catch(e){}
  var products = []; try { var raw = await env.KV.get('products:' + siteId); if (raw) products = JSON.parse(raw); } catch(e){}
  if (!Array.isArray(products) || pIdx >= products.length) return errPage('That product is no longer available.', slug);
  var product = products[pIdx];
  if(product?.pf) return errPage("Choose your variant on the shop page.",slug);
  if (!product || !product.name) return errPage('That product is no longer available.', slug);
  // Payouts follow the site's recorded owner account (Pro + ready Stripe Connect, or the platform owner's own site).
  var payee = await wsPayee(env, siteId);
  if (!payee) return errPage('This store is not currently accepting online payments.', slug);
  var stripeAccount = payee.platform ? '' : payee.account;
  if (!payee.platform && !stripeAccount) return errPage('This store has not finished connecting its payment account.', slug);
  var amount = priceToCents(product.price);
  if (!amount || amount < 50) return errPage('This product is not priced for online checkout.', slug);
  var appFee = 0;
  if (stripeAccount) { appFee = Math.round(amount * 0.02); if (appFee > amount - 1) appFee = amount - 1; if (appFee < 0) appFee = 0; }
  var currency = 'usd';
  var origin = slug ? ('https://' + slug + '.websprout.app') : 'https://websprout.app';
  var successUrl = origin + '/?ws_paid=1';
  var cancelUrl = origin + '/';
  var enc = encodeURIComponent;
  var sHeaders = { 'Authorization': 'Bearer ' + sk, 'Content-Type': 'application/x-www-form-urlencoded' };
  if (stripeAccount) sHeaders['Stripe-Account'] = stripeAccount;
  var bodyStr = 'mode=payment'
    + '&success_url=' + enc(successUrl)
    + '&cancel_url=' + enc(cancelUrl)
    + '&line_items[0][quantity]=1'
    + '&line_items[0][price_data][currency]=' + enc(currency)
    + '&line_items[0][price_data][unit_amount]=' + amount
    + '&line_items[0][price_data][product_data][name]=' + enc(String(product.name).slice(0, 120));
  if (product.desc) bodyStr += '&line_items[0][price_data][product_data][description]=' + enc(String(product.desc).slice(0, 200));
  if (appFee > 0) bodyStr += '&payment_intent_data[application_fee_amount]=' + appFee;
  try { bodyStr += await wsStoreSellerText(env, siteId, slug); } catch(e){}
  try {
    var r = await fetch('https://api.stripe.com/v1/checkout/sessions', { method: 'POST', headers: sHeaders, body: bodyStr });
    var j = await r.json();
    if (!r.ok || j.error || !j.url) return errPage('We could not start checkout. Please try again in a moment.', slug);
    try { await logEvent(request, env, 'store_checkout', { site: siteId, anon: true, props: { amount: amount, fee: appFee, items: 1 } }); } catch(e){}
    return new Response(null, { status: 302, headers: { 'Location': j.url } });
  } catch(e) { return errPage('We could not start checkout. Please try again in a moment.', slug); }
}
function cartInjection(products, siteId, preview){
  function _cl(x){ return String(x||'').split('<').join('').split('>').join(''); }
  var pdata = products.map(function(p){ return { n:_cl(p.name), pr:_cl(p.price), im:_cl(p.img) }; });
  var dataJson = JSON.stringify(pdata);
  return `
<script>
(function(){
  try{
    var SITE=${JSON.stringify(siteId)};
    var P=${dataJson};
    var PREVIEW=${preview?'true':'false'}; var KEY="wscart_"+SITE;
    function gv(){ try{ return JSON.parse(localStorage.getItem(KEY)||"{}")||{}; }catch(e){ return {}; } }
    function sv(c){ try{ localStorage.setItem(KEY,JSON.stringify(c)); }catch(e){} render(); }
    function cents(s){ var t=String(s).replace(/(\\d),(?=\\d{3}\\b)/g,"$1"); var c=t.match(/[$£€]\\s*(\\d+(?:\\.\\d{1,2})?)/); var m=c?[c[1]]:t.match(/\\d+(?:\\.\\d{1,2})?/); var n=m?parseFloat(m[0]):0; return (isFinite(n)&&n>0)?Math.round(n*100):0; }
    function money(c){ return "$"+(c/100).toFixed(2); }
    function esc(s){ return String(s).replace(/[<>&"']/g,function(ch){ return ch==="<"?"&lt;":ch===">"?"&gt;":ch==="&"?"&amp;":ch==='"'?"&quot;":"&#39;"; }); }
    var btn,ov,panel,itemsEl,totEl,ctEl;
    function count(c){ var n=0; for(var k in c){ n+=c[k]; } return n; }
    function open(){ if(ov){ ov.style.display="block"; render(); } }
    function close(){ if(ov){ ov.style.display="none"; } }
    function render(){
      if(!itemsEl) return;
      var c=gv(); var n=count(c);
      if(ctEl) ctEl.textContent=n;
      if(btn) btn.style.display=n>0?"inline-flex":"none";
      var html="", total=0, any=false;
      for(var k in c){
        var i=parseInt(k,10); var q=c[k]; if(!P[i]||q<1) continue; any=true;
        total+=cents(P[i].pr)*q;
        html+="<div style='display:flex;gap:10px;align-items:center;padding:12px 0;border-bottom:1px solid var(--wsc-line)'>";
        html+=(P[i].im?("<img src='"+esc(P[i].im)+"' style='width:46px;height:46px;object-fit:cover;border-radius:8px;flex-shrink:0'>"):"");
        html+="<div style='flex:1;min-width:0'><div style='font-weight:600;color:var(--wsc-fg)'>"+esc(P[i].n)+"</div><div style='color:var(--wsc-sub);font-size:12px'>"+esc(P[i].pr)+"</div></div>";
        html+="<div style='display:flex;align-items:center;gap:6px'><button type='button' data-d='"+i+"' style='width:26px;height:26px;border:1px solid var(--wsc-line);background:transparent;color:var(--wsc-fg);border-radius:6px;cursor:pointer;font-size:15px'>-</button><span style='min-width:18px;text-align:center;color:var(--wsc-fg)'>"+q+"</span><button type='button' data-a='"+i+"' style='width:26px;height:26px;border:1px solid var(--wsc-line);background:transparent;color:var(--wsc-fg);border-radius:6px;cursor:pointer;font-size:15px'>+</button></div>";
        html+="</div>";
      }
      itemsEl.innerHTML=any?html:"<div style='color:var(--wsc-sub);text-align:center;padding:56px 20px'><div style='font-size:34px;margin-bottom:10px'>🛒</div><div style='font-weight:600;color:var(--wsc-sub)'>Your cart is empty</div></div>";
      if(totEl) totEl.textContent=total>0?money(total):"—";
      var bs=itemsEl.querySelectorAll("button");
      for(var b=0;b<bs.length;b++){ bs[b].onclick=function(){ var a=this.getAttribute("data-a"), d=this.getAttribute("data-d"); var cc=gv(); if(a!==null){ cc[a]=(cc[a]||0)+1; } else if(d!==null){ cc[d]=(cc[d]||0)-1; if(cc[d]<1){ delete cc[d]; } } sv(cc); }; }
    }
    // Shown inline under the Checkout button (never a browser alert).
    function msg(t){ var m=document.getElementById("wsCartMsg"); if(!m) return; m.textContent=t||""; m.style.display=t?"block":"none"; }
    function checkout(){ msg(""); if(PREVIEW){ msg("Publish your site to accept payments. Checkout is disabled in preview."); return; }
      var c=gv(); var items=[]; for(var k in c){ if(c[k]>0){ items.push({p:parseInt(k,10),qty:c[k]}); } }
      if(!items.length) return;
      var co=document.getElementById("wsCartCo"); if(co){ co.disabled=true; co.textContent="Starting checkout..."; }
      fetch("/cart-checkout",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({site:SITE,items:items})}).then(function(r){ return r.json(); }).then(function(j){
        if(j&&j.url){ location.href=j.url; } else { if(co){ co.disabled=false; co.textContent="Checkout →"; } msg(((j&&j.error)?j.error+". ":"Could not start checkout. ")+"Please try again, or contact the shop directly."); }
      }).catch(function(){ if(co){ co.disabled=false; co.textContent="Checkout →"; } msg("Could not reach checkout. Please check your connection and try again."); });
    }
    function build(){
      if(document.getElementById("wsCartBtn")) return; function _prgb(c){c=c||"";var i=c.indexOf("(");if(i<0)return null;var j=c.indexOf(")");var a=c.slice(i+1,j).split(",");var o=[];for(var k=0;k<a.length;k++)o.push(parseFloat(a[k]));return o.length>=3?o:null;} function _lum(pp){if(!pp)return -1;if(pp.length>3&&pp[3]<0.05)return -1;function ch(v){v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4);}return 0.2126*ch(pp[0])+0.7152*ch(pp[1])+0.0722*ch(pp[2]);} function _themeDark(){var el=document.body;while(el){var st=getComputedStyle(el);var pc=_prgb(st.backgroundColor);if(pc&&(pc.length<4||pc[3]>0.5)){return _lum(pc)<0.42;}var bi=st.backgroundImage||"";if(bi.indexOf("gradient")>-1){var qq=bi.indexOf("rgb");if(qq>-1){var ee=bi.indexOf(")",qq);var gp=_prgb(bi.slice(qq,ee+1));if(gp)return _lum(gp)<0.42;}}if(el===document.documentElement)break;el=el.parentElement;}return false;} var DARK=_themeDark(); var VARS=DARK?"--wsc-fg:#fff;--wsc-sub:rgba(255,255,255,.55);--wsc-line:rgba(255,255,255,.12);--wsc-foot:rgba(255,255,255,.04);--wsc-btn:#fff;--wsc-btnfg:#111;":"--wsc-fg:#111;--wsc-sub:#999;--wsc-line:#efefef;--wsc-foot:#fafafa;--wsc-btn:#111;--wsc-btnfg:#fff;"; var CBG=DARK?"#1a1a1e":"#ffffff"; var CSH=DARK?"0 24px 70px rgba(0,0,0,.6)":"0 24px 70px rgba(0,0,0,.22)";
      btn=document.createElement("div"); btn.id="wsCartBtn";
      btn.style.cssText="position:fixed;right:18px;bottom:18px;z-index:2147483000;background:"+(DARK?"#fff":"#111")+";color:"+(DARK?"#111":"#fff")+";border-radius:100px;padding:13px 20px;font:700 15px system-ui,-apple-system,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.3);cursor:pointer;display:none;align-items:center;gap:8px";
      btn.innerHTML="🛒 Cart (<span id='wsCartCt'>0</span>)";
      btn.onclick=open; document.body.appendChild(btn);
      ov=document.createElement("div"); ov.id="wsCartOv";
      ov.style.cssText="position:fixed;inset:0;z-index:2147483001;background:rgba(0,0,0,.15);display:none";
      ov.onclick=function(e){ if(e.target===ov){ close(); } };
      panel=document.createElement("div");
      panel.style.cssText="position:absolute;right:18px;bottom:88px;width:360px;max-width:calc(100vw - 36px);max-height:72vh;"+VARS+"background:"+CBG+";color:var(--wsc-fg);border:1px solid var(--wsc-line);border-radius:18px;box-shadow:"+CSH+";display:flex;flex-direction:column;overflow:hidden;font:14px system-ui,-apple-system,sans-serif";
      panel.innerHTML="<div style='padding:20px;border-bottom:1px solid var(--wsc-line);display:flex;justify-content:space-between;align-items:center'><b style='font-size:17px;font-weight:800;letter-spacing:-.02em'>Your Cart</b><span id='wsCartX' style='cursor:pointer;font-size:24px;line-height:1;color:var(--wsc-sub);padding:0 4px'>×</span></div><div id='wsCartItems' style='flex:1;overflow:auto;padding:8px 20px'></div><div style='padding:20px;border-top:1px solid var(--wsc-line);background:var(--wsc-foot)'><div style='display:flex;justify-content:space-between;font-weight:800;font-size:17px;margin-bottom:14px'><span>Total</span><span id='wsCartTot'>$0.00</span></div><button type='button' id='wsCartCo' style='width:100%;background:var(--wsc-btn);color:var(--wsc-btnfg);border:none;border-radius:12px;padding:14px;font-size:15px;font-weight:800;cursor:pointer'>Checkout →</button><div id='wsCartMsg' role='alert' style='display:none;margin-top:10px;font-size:13px;line-height:1.45;color:var(--wsc-fg);background:rgba(217,58,58,.12);border-left:3px solid #d93a3a;padding:9px 11px;border-radius:6px'></div><div style='text-align:center;font-size:11px;color:var(--wsc-sub);margin-top:10px'>Secure checkout · powered by Stripe</div></div>";
      ov.appendChild(panel); document.body.appendChild(ov);
      itemsEl=document.getElementById("wsCartItems"); totEl=document.getElementById("wsCartTot"); ctEl=document.getElementById("wsCartCt");
      var x=document.getElementById("wsCartX"); if(x){ x.onclick=close; }
      var co=document.getElementById("wsCartCo"); if(co){ co.onclick=checkout; }
      render();
    }
    window.wsPrintBuy=async function(form,i){
      var button=form.querySelector("button"), note=form.querySelector("[role=alert]");
      if(PREVIEW){note.textContent="Checkout disabled in preview.";return;}
      if(button.disabled)return;
      button.disabled=true; note.textContent="Checking your selections…";
      var option=form.querySelector("select").selectedOptions[0];
      var answers=Array.from(form.querySelectorAll("[data-field]"),function(el){return {id:el.dataset.field,text:el.value};});
      try{
        var item={p:i,product:form.dataset.product,variant:Number(option.value),price:Number(option.dataset.price),qty:1,answers:answers};
        var r=await fetch("/cart-checkout",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({site:SITE,items:[item]})});
        var data=await r.json();
        if(data.url){location.href=data.url;return;}
        note.textContent=data.error||"Checkout unavailable.";
      }catch(e){note.textContent="Could not reach checkout.";}
      button.disabled=false;
    };
    window.wsAddToCart=function(i){ if(!ov){ build(); } var c=gv(); c[i]=(c[i]||0)+1; sv(c); open(); };
    if(document.readyState!=="loading"){ build(); } else { document.addEventListener("DOMContentLoaded",build); }
  }catch(e){}
})();
</script>`;
}
async function doCartCheckout(request, env){
  try{
    if(!env.KV) return fail('Storage not configured');
    var b = await request.json();
    var siteId = String(b.site||'').trim();
    if(!/^[A-Za-z0-9_-]{4,40}$/.test(siteId)) return fail('Your cart is empty');
    var items = Array.isArray(b.items) ? b.items : [];
    // Reject the whole request before any invalid lines can be skipped.
    if(items.length>50 || items.some(x=>!x || typeof x!=='object')) return fail('Invalid cart. Check your items.');
    const personalized=items.some(x=>'product' in x || 'variant' in x || 'answers' in x);
    if(personalized && (items.length!==1 || !Number.isSafeInteger(items[0].p) || items[0].p<0))
      return fail('Check out a Printify product separately.');
    if(!siteId || !items.length) return fail('Your cart is empty');
    var sk = (env.STRIPE_SECRET_KEY||'').trim();
    if(!sk) return fail('Payments are not configured yet');
    var products = [];
    try{ var raw = await env.KV.get('products:'+siteId); if(raw){ products = JSON.parse(raw); } }catch(e){}
    if(!products.length || (products.some(p=>p.pf) && items.every(x=>x.n && x.p==null && !x.product))){ try{ var raw3 = await env.KV.get('v3products:'+siteId); if(raw3){ products = JSON.parse(raw3); } }catch(e){} }
    if(!products.length) return fail('This store has no products');
    // Payouts follow the site's recorded owner account (Pro + ready Stripe Connect, or the platform owner's own site).
    var payee = await wsPayee(env, siteId);
    if(!payee) return fail('This store is not currently accepting online payments');
    var stripeAccount = payee.platform ? '' : payee.account;
    if(!payee.platform && !stripeAccount) return fail('This store has not finished connecting its payment account');
    var prepared;
    var lines = []; var total = 0;
    for(var i=0;i<items.length;i++){
      var idx = parseInt(items[i].p,10);
      // Structured shops send the product name; look it up in the stored list (prices always come from the server).
      if(isNaN(idx) && items[i].n){ var nm=String(items[i].n); for(var pi=0;pi<products.length;pi++){ if(products[pi] && String(products[pi].name)===nm){ idx=pi; break; } } }
      var qty = parseInt(items[i].qty,10)||1; if(qty<1){ qty=1; } if(qty>99){ qty=99; }
      if(isNaN(idx)||idx<0||idx>=products.length) continue;
      var prod = products[idx]; if(!prod) continue;
      if(personalized && !prod.pf) return fail('Product changed. Reload the shop.');
      if(prod.pf){
        if(b.items.length!==1) return fail('Check out a Printify product separately.');
        try{ prepared=await pfPrepare(env,siteId,stripeAccount,prod.pf,items[i]); }catch(_){}
        if(!prepared) return fail('Cannot verify variant or personalization. Check your selections or contact the shop.');
      }
      var amount = prepared?prepared.variant.price:priceToCents(prod.price);
      if(!amount || amount<50) continue;
      total += amount*qty;
      lines.push({ name:String(prod.name||'Item').slice(0,120), amount:amount, qty:qty, desc:prod.desc?String(prod.desc).slice(0,200):'' });
    }
    if(!lines.length || total<50) return fail('Nothing in your cart can be purchased online');
    var appFee = 0;
    if(stripeAccount){ appFee = Math.round(total*0.02); if(appFee>total-1){ appFee=total-1; } if(appFee<0){ appFee=0; } }
    var slug = '';
    try{ slug = (await env.KV.get('slugof:'+siteId))||''; }catch(e){}
    var origin = slug ? ('https://'+slug+'.websprout.app') : 'https://websprout.app';
    if(prepared && new URL(request.url).hostname.endsWith('.workers.dev')){
      origin=new URL(request.url).origin+'/s/'+encodeURIComponent(slug);
    }
    var enc = encodeURIComponent;
    var sHeaders = { 'Authorization':'Bearer '+sk, 'Content-Type':'application/x-www-form-urlencoded' };
    if(stripeAccount){ sHeaders['Stripe-Account'] = stripeAccount; }
    var body = 'mode=payment&success_url='+enc(origin+'/?ws_paid=1')+'&cancel_url='+enc(origin+'/');
    if(prepared){
      lines[0].name=(lines[0].name+' / '+prepared.variant.title).slice(0,200);
      body+='&metadata[pf_order]='+prepared.id+'&shipping_address_collection[allowed_countries][0]=US&phone_number_collection[enabled]=true';
    }
    for(var li=0;li<lines.length;li++){
      body += '&line_items['+li+'][quantity]='+lines[li].qty;
      body += '&line_items['+li+'][price_data][currency]=usd';
      body += '&line_items['+li+'][price_data][unit_amount]='+lines[li].amount;
      body += '&line_items['+li+'][price_data][product_data][name]='+enc(lines[li].name);
      if(lines[li].desc){ body += '&line_items['+li+'][price_data][product_data][description]='+enc(lines[li].desc); }
    }
    if(appFee>0){ body += '&payment_intent_data[application_fee_amount]='+appFee; }
    try { body += await wsStoreSellerText(env, siteId, slug); } catch(e){}
    try {
      var r = await fetch('https://api.stripe.com/v1/checkout/sessions', { method:'POST', headers:sHeaders, body:body });
      var j = await r.json();
    } catch (_) { return fail('We could not start checkout. Please try again.'); }
    if(!r.ok || j.error || !j.url) return fail('We could not start checkout. Please try again.');
    if(prepared){
      if(typeof j.id!=='string' || !j.id.startsWith('cs_test_') || j.livemode!==false)
        return fail('Expected a test checkout session.');
      const bound=await env.PF_DB.prepare("UPDATE pf_orders SET session=? WHERE id=? AND session IS NULL AND state='pending'")
        .bind(j.id,prepared.id).run();
      if(bound.meta.changes!==1) return fail('Could not confirm checkout. Please try again.');
    }
    try { await logEvent(request, env, 'store_checkout', { site: siteId, anon: true, props: { amount: total, fee: appFee, items: lines.length } }); } catch(e){}
    return succeed({ url:j.url });
  }catch(e){ return wsErr(e); }
}
function renderProductGrid(products, siteId, checkoutEnabled, inquireHref){
  if (!Array.isArray(products) || !products.length) return '<div style="text-align:center;opacity:.6;padding:40px 0;font-size:1rem">Products coming soon.</div>';
  var esc = function(x){ return String(x==null?'':x).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); };
  var cards = products.map(function(p, i){
    // Background images cannot fire onerror: a hidden probe <img> swaps a broken photo for the plain tile.
    var imgOk = p.img && /^(https?:\/\/|data:image\/)/i.test(String(p.img)) && !/[()'"\\\s]/.test(String(p.img).slice(0, 2000).replace(/^data:image\/[a-z+]+;base64,/i, ''));
    var img = imgOk ? ('<div class="wsp-img" style="background-image:url(' + esc(p.img) + ')"><img src="' + esc(p.img) + '" alt="" hidden onerror="var d=this.parentNode;if(d){d.style.backgroundImage=\'none\';d.classList.add(\'wsp-noimg\');}this.remove();"></div>') : '<div class="wsp-img wsp-noimg"></div>';
    var price = p.price ? ('<div class="wsp-price">' + esc(p.price) + '</div>') : '';
    var desc = p.desc ? ('<div class="wsp-desc">' + esc(p.desc) + '</div>') : '';
    var buy;
    if(p.pf) buy=pfForm(p.pf,i,esc,checkoutEnabled);
    else if (p.payUrl && /^https:\/\//i.test(p.payUrl)) buy = '<a class="wsp-buy" href="' + esc(p.payUrl) + '" target="_blank" rel="noopener">Buy now</a>';
    else if (checkoutEnabled && siteId && priceToCents(p.price) >= 50) buy = '<button class="wsp-buy" type="button" onclick="wsAddToCart(' + i + ')">Add to cart</button>';
    else buy = inquireHref ? '<a class="wsp-buy" href="' + esc(inquireHref) + '">Inquire</a>' : '';
    return '<div class="wsp-card" data-category="' + esc(p.category||'') + '">' + img + '<div class="wsp-body"><div class="wsp-name">' + esc(p.name||'Product') + '</div>' + price + desc + buy + '</div></div>';
  }).join('');
  var css = '<style>.wsp-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:22px;max-width:1100px;margin:0 auto;padding:8px 0}.wsp-card{border:1px solid rgba(128,128,128,.18);border-radius:14px;overflow:hidden;display:flex;flex-direction:column;background:rgba(128,128,128,.04)}.wsp-img{aspect-ratio:4/3;background-size:cover;background-position:center}.wsp-noimg{background:linear-gradient(135deg,rgba(128,128,128,.12),rgba(128,128,128,.05))}.wsp-body{padding:16px;display:flex;flex-direction:column;gap:6px}.wsp-name{font-weight:700;font-size:1.05rem}.wsp-price{font-weight:700;opacity:.85}.wsp-desc{font-size:.9rem;opacity:.7;line-height:1.5}.wsp-buy{margin-top:8px;display:inline-block;text-align:center;padding:10px 16px;border:1px solid currentColor;border-radius:10px;text-decoration:none;color:inherit;font-weight:600}.wsp-buy:hover{opacity:.8}.wsp-tabs{position:relative;display:flex;flex-wrap:wrap;gap:6px;justify-content:center;max-width:1100px;margin:0 auto 26px;padding-bottom:12px}.wsp-tab{background:none;border:none;font:inherit;font-weight:700;font-size:.9rem;letter-spacing:.03em;text-transform:uppercase;color:inherit;opacity:.45;cursor:pointer;padding:6px 14px;transition:opacity .2s}.wsp-tab.wsp-tab-on{opacity:1}.wsp-tab-ind{position:absolute;bottom:0;height:2px;background:currentColor;border-radius:2px;transition:left .28s ease,width .28s ease;left:0;width:0}</style>';
  var _cats=[]; products.forEach(function(pp){ var cc=String(pp.category||'').trim(); if(cc && _cats.indexOf(cc)<0) _cats.push(cc); }); var _tabs=''; if(_cats.length>=2){ _tabs='<div class="wsp-tabs"><button type="button" class="wsp-tab wsp-tab-on" data-cat="">All</button>'; _cats.forEach(function(cc){ _tabs+='<button type="button" class="wsp-tab" data-cat="'+esc(cc)+'">'+esc(cc)+'</button>'; }); _tabs+='<span class="wsp-tab-ind"></span></div>'; } return css + _tabs + '<div class="wsp-grid">' + cards + '</div>';
}
async function doProducts(request, env){
  try {
    if (!env.KV) return fail('Storage not configured');
    const url = new URL(request.url);
    if (request.method === 'GET') {
      const siteId = url.searchParams.get('siteId') || '';
      const key = url.searchParams.get('key') || '';
      if (!siteId || !(await siteKeyOk(siteId, key, env))) return new Response(JSON.stringify({ error:'Invalid key' }), { status:403, headers:{'Content-Type':'application/json'} });
      let products = [];
      try {
        const raw = await env.KV.get('products:' + siteId);
        if(raw!=null) products=JSON.parse(raw);
        if(!Array.isArray(products)) throw new Error('Invalid catalog');
      } catch(_) { return fail('Could not load saved products. Try again.'); }
      return succeed({ ok:true, products: products });
    }
    const b = await request.json();
    if (!b.siteId || !b.key) return fail('Missing data');
    if (!(await siteKeyOk(b.siteId, b.key, env))) return new Response(JSON.stringify({ error:'Invalid key' }), { status:403, headers:{'Content-Type':'application/json'} });
    let _pro = false;
    try { const _s = await getSession(request, env); if (_s){ const _u = JSON.parse((await env.KV.get('user:'+(_s.email||'').toLowerCase()))||'{}'); _pro = !!(_u && _u.plan==='pro') || ((_s.email||'').toLowerCase()===SUPPORT_EMAIL.toLowerCase()); } } catch(e){}
    if (!_pro) return fail('PRO_REQUIRED');
    if(!Array.isArray(b.products) || b.products.some(p=>!p || typeof p.name!=='string' || !p.name.trim()))
      return fail('Invalid product data. Nothing saved.');
    let products = b.products;
    if(products.length>1000) return fail('Maximum 1000 products. Nothing saved.');
    const refs=products.filter(p=>p.pf).map(p=>p.pf.id);
    const catalog=new Map();
    if(refs.length || b.siteId===env.PRINTIFY_SITE){
      // Protect removal of the last mapping as well as adding or changing one.
      const editor=(await getSession(request,env))?.email?.toLowerCase();
      if(!editor || editor!==String(await wsSiteOwner(env,b.siteId)).toLowerCase()) return fail('Wrong Printify site or owner');
    }
    if(refs.length){
      if(!pfEnabled(env,b.siteId)) return fail('Printify is unavailable for this site.');
      if(refs.some(id=>typeof id!=='string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(id))) return fail('Invalid Printify mapping.');
      const rows=await env.PF_DB.prepare('SELECT product,data FROM pf_catalog WHERE site=? AND shop=? AND product IN (SELECT value FROM json_each(?))').bind(b.siteId,env.PRINTIFY_SHOP,JSON.stringify(refs)).all();
      for(const r of rows.results) catalog.set(r.product,JSON.parse(r.data));
      if(catalog.size!==refs.length || products.some(p=>p.pf && (p.pf.shop!==env.PRINTIFY_SHOP ||
         JSON.stringify(p.pf)!==JSON.stringify(catalog.get(p.pf.id))))) return fail('Duplicate or missing mapping. Reimport from this shop.');
    }
    products = products.map(function(p){ var pu=String(p.payUrl||'').trim().slice(0,600); if(!/^https:\/\//i.test(pu)) pu=''; return { pf:p.pf?catalog.get(p.pf.id):undefined, name:String(p.name||'').slice(0,140), price:String(p.price||'').slice(0,40), img:String(p.img||'').slice(0,600), desc:String(p.desc||'').slice(0,500), payUrl:p.pf?'':pu, category:String(p.category||'').slice(0,40) }; }).filter(function(p){ return p.name; });
    // Products appear on the live site without a new publish, so they get the same content check as a publish.
    if (products.length) {
      const _txt = products.map(function(p){ return [p.name, p.desc, p.category].filter(Boolean).join(' - '); }).join('\n').replace(/[<>]/g, ' ');
      const _mv = await wsModCheck(env, { name: 'Shop products', slug: '', pages: ['<p>' + _txt + '</p>'] });
      if (_mv.status === 'block') return new Response(JSON.stringify({ error: wsModMessage(_mv.category), moderation: true }), { status: 422, headers: { 'Content-Type': 'application/json' } });
    }
    for(const p of products) if(p.pf) p.price='$'+(p.pf.variants[0].price/100).toFixed(2);
    if(new TextEncoder().encode(JSON.stringify(products)).length>24000000) return fail('Catalog too large. Nothing saved.');
    await env.KV.put('products:' + b.siteId, JSON.stringify(products));
    return succeed({ ok:true, products: products });
  } catch(e){ return wsErr(e); }
}
async function doStorePreview(request, env){
  try {
    if (!env.KV) return new Response("", {status:200, headers:{"Content-Type":"text/html"}});
    const url = new URL(request.url);
    const siteId = url.searchParams.get("siteId") || "";
    const key = url.searchParams.get("key") || "";
    if (!siteId || !(await siteKeyOk(siteId, key, env))) return new Response("", {status:403});
    let products = [];
    try { const raw = await env.KV.get("products:" + siteId); if (raw) products = JSON.parse(raw); } catch(e){}
    const cart = (products && products.length) ? cartInjection(products, siteId, true) : "";
    return new Response(cart, {status:200, headers:{"Content-Type":"text/html; charset=utf-8"}});
  } catch(e){ return new Response("", {status:200, headers:{"Content-Type":"text/html"}}); }
}