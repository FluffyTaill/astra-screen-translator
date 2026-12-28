/* Chromium test against actual unpacked Astra package backend and UI.
   Network and Windows OCR are mocked in this isolated test only. */
const assert=require("node:assert/strict"), fs=require("node:fs"), os=require("node:os"), path=require("node:path");
const { chromium }=require("playwright");
const pkg=path.resolve(process.argv[2]||".");
process.env.ST_NO_HELPER="1";process.env.APPDATA=fs.mkdtempSync(path.join(os.tmpdir(),"st-privacy-ui-"));
const P=require(path.join(pkg,"dist/index.js")),H=P.internals.helper,call=P.app.definition.ui.onCall;
Object.assign(H,{languages:async()=>[{tag:"en-US",name:"English"}],voices:async()=>[],setConfig:async()=>{},setHotkeys:async()=>{},hide:async()=>{},show:async()=>{},note:async()=>{},record:async()=>[],fonts:async()=>[],utter:async()=>({voice:"",bytes:0,ms:0})});
const trace=[];
let localUp=false;
globalThis.fetch=async (u,o={})=>{
  const url=String(u);
  if(url.startsWith("http://localhost:11434")) {
    trace.push("local");assert.equal(o.redirect,"error");
    if(!localUp)throw new TypeError("fetch failed");
    return Response.json({message:{content:"Локальный результат"}});
  }
  if(url.includes("translate.googleapis.com")){
    trace.push("google");return Response.json([[["Облачный результат","test"]],null,"en"]);
  }
  trace.push("unexpected:"+new URL(url).hostname);throw new Error("blocked unexpected test network");
};
(async()=>{
  await call.saveSettings({...P.DEFAULTS,engine:"ai",aiProvider:"ollama",privacyMode:"auto",liveAi:false});
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM||"/tmp/chromium",headless:true,args:["--no-sandbox","--disable-dev-shm-usage","--single-process"]});
  try{
    const page=await browser.newPage({viewport:{width:1024,height:690}});
    const errors=[];page.on("pageerror",e=>errors.push(String(e)));
    await page.exposeFunction("bridge",(method,args)=>{assert.equal(typeof call[method],"function");return call[method](args,{activeTriggers:[]});});
    await page.addInitScript(()=>{window.astra={callBackend:(m,p={})=>bridge(m,p)};});
    await page.goto("file://"+path.join(pkg,"ui/index.html"));await page.locator("#tile-engine").click();
    const modal=page.locator(".win");
    await modal.getByText("Только на этом ПК · облако заблокировано",{exact:true}).waitFor();
    assert.equal(await modal.locator('[data-k="fallback"]').count(),0);
    trace.length=0;
    await modal.getByRole("button",{name:"Проверить",exact:true}).click();
    await modal.getByText(/Ollama не запущен/).waitFor();
    assert.deepEqual(trace,["local"]);
    await modal.getByRole("button",{name:"Разрешить облачный резерв",exact:true}).click();
    await modal.getByText("Локальный ИИ + облачный резерв разрешён",{exact:true}).waitFor();
    assert.equal(P.internals.settings.privacyMode,"hybrid");
    trace.length=0;
    await modal.getByRole("button",{name:"Проверить",exact:true}).click();
    await modal.getByText(/Облачный результат/).waitFor();
    assert.deepEqual(trace,["local","google"]);
    await modal.getByRole("button",{name:"Только на этом ПК",exact:true}).click();
    await modal.getByText("Только на этом ПК · облако заблокировано",{exact:true}).waitFor();
    assert.equal(P.internals.settings.privacyMode,"local");
    await modal.getByRole("button",{name:"Настроить локальный ИИ",exact:true}).click();
    await modal.locator('[data-k="aiProvider"]').selectOption("gemini");
    await page.waitForFunction(()=>document.querySelector('[data-k="aiProvider"]')?.value==="gemini");
    await modal.getByRole("button",{name:"Настройки переводчика",exact:true}).click();
    await modal.getByText(/Нужна локальная модель и адрес localhost/).waitFor();
    trace.length=0;
    await modal.getByRole("button",{name:"Проверить",exact:true}).click();
    await modal.getByText(/Локальный режим:/).waitFor();
    assert.deepEqual(trace,[]);
    await modal.getByRole("button",{name:"Настроить локальный ИИ",exact:true}).click();
    await modal.locator('[data-k="aiProvider"]').selectOption("ollama");
    await page.waitForFunction(()=>document.querySelector('[data-k="aiProvider"]')?.value==="ollama");
    await page.getByText(/Субтитры используют локальный ИИ/).waitFor();
    await modal.getByRole("button",{name:"Настройки переводчика",exact:true}).click();
    localUp=true;trace.length=0;
    await modal.getByRole("button",{name:"Проверить",exact:true}).click();
    await modal.getByText("Локальный результат",{exact:false}).waitFor();
    assert.deepEqual(trace,["local"]);
    await page.setViewportSize({width:430,height:680});
    await page.screenshot({path:process.env.PRIVACY_SCREENSHOT||"/tmp/st-privacy-028.png"});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+2),true,"narrow screen doesn't overflow");
    await modal.getByRole("button",{name:"Автоматически",exact:true}).click();
    await modal.locator('[data-k="engine"]').selectOption("google");
    await modal.getByText(/Автоматически · выбранный облачный переводчик/).waitFor();
    trace.length=0;
    await modal.getByRole("button",{name:"Проверить",exact:true}).click();
    await modal.getByText(/Облачный результат/).waitFor();
    assert.ok(trace.every(x=>x==="google")); // same sample can be served by cloud cache
    trace.length=0;
    assert.equal((await call.testTranslate({text:"A fresh ordinary cloud request"})).engine,"google");
    assert.deepEqual(trace,["google"]);
    assert.deepEqual(errors,[]);
    console.log("PASS actual packaged UI: legacy strict, unavailable local no cloud, explicit hybrid fallback, revoke, block cloud model, local success, narrow layout, ordinary Google intact, no page errors");
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
