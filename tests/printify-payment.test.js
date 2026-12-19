const {DatabaseSync}=require('node:sqlite');
const fs=require('node:fs'), vm=require('node:vm'), assert=require('node:assert/strict');
const {createHmac}=require('node:crypto');
module.exports=async function({browser},t){
  const db=new DatabaseSync(':memory:');
  db.exec(fs.readFileSync('docs/printify-stage.sql','utf8'));
  const PF_DB={prepare(sql){
    const q=db.prepare(sql);
    return {bind(...args){return {first:()=>q.get(...args),all:()=>({results:q.all(...args)}),run:()=>({meta:q.run(...args)})};}};
  }};
  const kv=new Map([['user:owner@example.test','{"plan":"pro"}']]);
  const env={PF_DB,KV:{get:key=>kv.get(key),put:(key,value)=>kv.set(key,value)},PRINTIFY_IMPORT_ENABLED:'1',
    PRINTIFY_SITE:'site1',PRINTIFY_SHOP:'42',PRINTIFY_MANUAL_VERIFIED_SHOP:'42',PRINTIFY_TOKEN:'fixture',
    STRIPE_SECRET_KEY:'sk_test_fixture',STRIPE_WEBHOOK_SECRET_TEST:'test'};
  let surcharge=0,warning=false,live=false,sessions=0,failure=0, attempts=0, orders=[],config,params,image=false;
  const g=vm.createContext({crypto,Response,URL,TextEncoder,AbortSignal,console, SUPPORT_EMAIL:'owner@example.test',
    succeed:Response.json,fail:error=>Response.json({error}),wsErr:e=>{throw e;},wsPayee:()=>({platform:true}),
    wsModCheck:()=>({}),siteKeyOk:()=>true,getSession:()=>({email:'owner@example.test'}),wsSiteOwner:()=> 'owner@example.test',
    fetch:async(url,opt)=>{
      if(url.endsWith('/products/tee.json'))return Response.json({id:'tee',variants:[1,2].map(id=>({id,title:'Size '+id,is_enabled:true,price:1000*id+surcharge}))});
      if(url.endsWith('/personalization_options.json'))return Response.json([{field_id:'front',label:'Name',type:image?'image':'textbox',text_options:{character_limit:10}}]);
      if(url.endsWith('/personalization.json')){
        config=JSON.parse(opt.body);
        return Response.json({warnings:warning?[{code:8510}]:[],personalisation_strategy:'manual',personalisation_instructions:config.items[0].input.text});
      }
      if(url.endsWith('/checkout/sessions')){
        sessions++;
        params=new URLSearchParams(opt.body);
        return Response.json({url:'https://example.test/pay',id:'cs_test_mock',livemode:live});
      }
      if(url.endsWith('/orders.json')){attempts++;if(failure)return new Response(null,{status:failure});orders.push(JSON.parse(opt.body));return Response.json({id:'receipt'});}
      throw Error(url);
    }});
  const src=file=>fs.readFileSync('src/'+file+'.js','utf8');
  for(const file of ['47-printify','47-store','44-auth-billing','46-account-saves'])vm.runInContext(src(file),g);
  g.getSession=()=>({email:"owner@example.test"});g.wsSiteOwner=()=>"owner@example.test";
  vm.runInContext(src('41-inbox-forms').split('\n').find(x=>x.startsWith('function wsSafeEq')),g);
  const {pf}=await (await g.pfDetails(env,'site1','tee')).json();
  image=true;
  assert.equal((await g.pfDetails(env,'site1','tee')).status,422);
  const products=Array.from({length:200},(_,i)=>({name:'ordinary '+i,price:'$3'}));
  products.push({name:'Tee',pf});
  const req=data=>new Request('https://example.test/',{method:'POST',body:JSON.stringify(data)});
  const saved=await (await g.doProducts(req({siteId:'site1',key:'key',products}),env)).json();
  assert.ok(saved.products,saved.error);
  assert.equal(saved.products.length,201);
  t.ok(true,'201 rows saved, unsupported image blocked');
  const save=async data=>(await g.doProducts(req({siteId:'site1',key:'key',products:data}),env)).json();
  const mapped=Array.from({length:201},(_,i)=>{
    const mapping={...pf,id:'item'+i};
    db.prepare('INSERT INTO pf_catalog VALUES(?,?,?,?)').run('site1','42',mapping.id,JSON.stringify(mapping));
    return {name:'Identical title',pf:mapping};
  });
  const large=await save(mapped);
  assert.equal(large.products.length,201);
  const reopened=await (await g.doProducts(new Request('https://example.test/products?siteId=site1&key=key'),env)).json();
  assert.deepEqual(reopened.products.map(p=>p.pf.id),mapped.map(p=>p.pf.id));
  assert.ok(reopened.products.every(p=>p.pf.variants.length===2 && p.pf.fields[0].id==='front'));
  t.ok(true,'201 same-name Printify mappings, variants and fields survive save and reload');
  await save(products);
  const initial=kv.get('products:site1');
  assert.ok((await save(null)).error);
  assert.ok((await save([{name:'Fake',pf:{...pf,fields:[]}}])).error);
  assert.ok((await save([products[200],products[200]])).error);
  assert.ok((await save(Array(1001).fill(products[0]))).error);
  g.wsSiteOwner=()=> 'other@example.test';
  assert.ok((await save([])).error);
  g.wsSiteOwner=()=> 'owner@example.test';
  assert.equal(kv.get('products:site1'),initial);
  kv.set('products:site1','broken');
  assert.ok((await (await g.doProducts(new Request('https://example.test/products?siteId=site1&key=key'),env)).json()).error);
  kv.set('products:site1',initial);
  t.ok(true,'invalid saves and unauthorized removal leave existing catalog intact');
  const page=await browser.newPage();
  let payload;
  try{
    await page.setContent(g.renderProductGrid(saved.products,'site1',true,'')+g.cartInjection(saved.products,'site1'));
    await page.evaluate(()=>{window.fetch=async(_,opts)=>{window.payload=JSON.parse(opts.body);return {json:async()=>({error:'test'})};};});
    await page.select('form select','2');
    await page.type('form input','Finch');
    await page.click('form button');
    payload=await page.evaluate(()=>window.payload);
  }finally{await page.close();}
  const checkout=async data=>(await g.doCartCheckout(req(data),env)).json();
  assert.ok((await checkout({...payload,site:'wrong'})).error);
  assert.ok((await checkout({...payload,items:[{...payload.items[0],variant:7}]})).error);
  const item=payload.items[0];
  assert.ok((await checkout(payload)).error); // upstream changed to image
  image=false;
  for(const change of [{qty:2},{product:'different'},{price:1},{answers:[]},{answers:[{id:'front',text:'           '}]},
    {answers:[{id:'front',text:'12345678901'}]},{answers:[{id:'back',text:'Finch'}]}]){
    assert.ok((await checkout({...payload,items:[{...item,...change}]})).error);
  }
  assert.ok((await checkout({...payload,items:[{p:0,qty:1},{...item,p:999}]})).error);
  surcharge=100;
  assert.ok((await checkout(payload)).error);
  surcharge=0; warning=true;
  assert.ok((await checkout(payload)).error);
  warning=false; env.PRINTIFY_MANUAL_VERIFIED_SHOP='';
  assert.ok((await checkout(payload)).error);
  env.PRINTIFY_MANUAL_VERIFIED_SHOP='42';
  env.STRIPE_SECRET_KEY='sk_live_fixture';
  assert.ok((await checkout(payload)).error);
  env.STRIPE_SECRET_KEY='sk_test_fixture';
  assert.equal(sessions,0);
  t.ok(true,'stale options, mixed carts, bad answers, missing approval and live keys fail before Stripe');
  assert.ok((await checkout(payload)).url);
  assert.equal(config.variant_id,2);
  assert.equal(config.require_all_personalization_fields,true);
  assert.equal(params.get('line_items[0][price_data][unit_amount]'),'2000');
  const id=params.get('metadata[pf_order]');
  const s={id:'cs_test_mock',metadata:{pf_order:id},mode:'payment',livemode:false,currency:'usd',payment_status:'paid',amount_total:2000,
    customer_details:{email:'fixture@example.test'},shipping_details:{name:'Test Buyer',address:{line1:'1 Test',city:'Test',country:'US',state:'CA',postal_code:'90001'}}};
  const notify=(obj,secret='test',extra={})=>{
    const body=JSON.stringify({id:crypto.randomUUID(),type:'checkout.session.completed',livemode:false,data:{object:obj},...extra});
    const time=Math.floor(Date.now()/1000);
    const sig=createHmac('sha256',secret).update(time+'.'+body).digest('hex');
    return g.doStripeWebhook(new Request('https://example.test/api/stripe/webhook',{method:'POST',body,headers:{'stripe-signature':'t='+time+',v1='+sig}}),env);
  };
  env.PRINTIFY_IMPORT_ENABLED='0';
  assert.equal((await notify(s)).status,503);
  env.PRINTIFY_IMPORT_ENABLED='1';
  await notify(s,'bad');await notify({...s,payment_status:'unpaid'});await notify({...s,id:'wrong'});
  await notify({...s,amount_total:2001});
  await notify({...s,currency:'cad'});
  await notify(s,'test',{account:'acct_wrong'});
  await notify(s,'test',{livemode:true});
  await notify({...s,livemode:true});
  await notify(s,'test',{type:'checkout.session.expired'});
  assert.equal(orders.length,0);
  t.ok(true,'payment account, currency, mode, amount, signature and event type checked');
  await Promise.all([notify(s),notify(s)]);await notify(s);
  assert.equal(orders.length,1);
  assert.equal(orders[0].line_items[0].variant_id,2);
  assert.equal(orders[0].line_items[0].personalisation.personalisation_instructions,'Finch');
  assert.equal(db.prepare('SELECT state FROM pf_orders').get().state,'sent');
  t.ok(true,'storefront to signed paid webhook with concurrent replay and one mock order');
  function another(key){
    db.prepare("INSERT INTO pf_orders(id,site,shop,account,amount,line,session) SELECT ?,site,shop,account,amount,line,? FROM pf_orders WHERE id=?").run(key,key,id);
    return {...s,id:key,metadata:{pf_order:key}};
  }
  const limited=another('limited');
  failure=429;
  assert.equal((await notify(limited)).status,503);
  failure=0;
  assert.equal((await notify(limited)).status,200);
  assert.equal(orders.length,2);
  const uncertain=another('unknown');
  failure=502;
  await notify(uncertain);
  failure=0;
  await notify(uncertain);
  assert.equal(attempts,4);
  assert.equal(db.prepare("SELECT state FROM pf_orders WHERE id='unknown'").get().state,'review');
  t.ok(true,'429 retried and ambiguous provider result held for reconciliation');
  const missing=another('address');
  assert.equal((await notify({...missing,shipping_details:null})).status,503);
  assert.equal(db.prepare("SELECT state FROM pf_orders WHERE id='address'").get().state,'review');
  const delayed=another('delayed');
  const modern={...delayed,shipping_details:null,collected_information:{shipping_details:s.shipping_details}};
  await notify(modern,'test',{type:'checkout.session.async_payment_succeeded'});
  await notify(modern);
  assert.equal(orders.length,3);
  t.ok(true,'missing address flagged and delayed payment with modern shipping details handled once');
  live=true;
  assert.ok((await checkout(payload)).error);
  live=false;
  assert.ok((await checkout({site:'site1',items:[{p:0,qty:2}]})).url);
  assert.equal(params.get('line_items[0][price_data][unit_amount]'),'300');
  assert.equal(params.get('metadata[pf_order]'),null);
  t.ok(true,'unexpected live session rejected and ordinary checkout has no Printify metadata');
  db.close();
};
