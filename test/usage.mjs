import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { CdpSession } from '../sidecars/prism_studio/cdp-bridge.mjs';
import { createCodexBridge } from '../codex/bridge.mjs';
import { parseUsage, usageReader } from '../codex/usage.mjs';

const home = await mkdtemp(join(tmpdir(),'neri-usage-'));
process.env.CODEX_HOME = home;
const id = '019be000-0000-7000-8000-000000000001';
const date = new Date(0x019be0000000);
const folder = join(home,'sessions',String(date.getFullYear()),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0'));
const event = JSON.stringify({type:'event_msg',timestamp:'2026-12-22T00:00:00Z',payload:{
  type:'token_count',private:'never expose',info:{total_token_usage:{total_tokens:18320,input_tokens:15000,cached_input_tokens:12000,output_tokens:3320,reasoning_output_tokens:510},last_token_usage:{total_tokens:4000},model_context_window:258400},
  rate_limits:{primary:{window_minutes:300,used_percent:40,resets_at:1797920000},secondary:{window_minutes:10080,used_percent:100}}
}});
await mkdir(folder,{recursive:true});
await writeFile(join(folder,'rollout-test-'+id+'.jsonl'),event+'\n{"type":"token_count"');
const read = usageReader();
assert.equal(await read('../invalid'),null);
assert.equal(parseUsage('{}'),null);
const data = await read(id);
assert.equal(data.quotas[1].remaining,0);
assert(!JSON.stringify(data).includes('never expose'));
const browser = await chromium.launch({channel:'msedge'});
const page = await browser.newPage();
const errors = [];
page.on('pageerror',e=>errors.push(e.message));
const server = createServer((req,res)=>res.end(JSON.stringify([{type:'page',url:'app://-/index.html',webSocketDebuggerUrl:'ws://127.0.0.1/mock'}])));
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
CdpSession.connect = async () => ({evaluate:code=>page.evaluate(code),close(){}});
let config = {nativeStyle:true,showUsage:true,skinEnabled:true,glassOpacity:.6,glassBlur:12,typingEffectsEnabled:false};
const settings = {getConfig:()=>config,updateConfig:p=>{config={...config,...p}}};
const bridge = createCodexBridge({settings,port:server.address().port});
async function tick(){
  await bridge.tick();
  assert.equal(bridge.getStatus().error,'');
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
}
try {
  await page.setContent(`<!doctype html><style>
    body{margin:0;font:14px system-ui}#root{display:flex;height:100vh}nav{width:260px;height:100%;background:#f5f5f5;display:flex;flex-direction:column}
    article{flex:1;overflow:auto;padding:14px}button{margin:8px}main{display:flex;flex:1;align-items:end;padding:24px}
    @media(prefers-color-scheme:dark){body{background:#212121;color:white}nav{background:#171717}}
    </style><div id="root" data-app-shell-frame><aside id="app-shell-sidebar"><nav class="sidebar-navigation">
    <article><div data-app-action-sidebar-thread-active="true" data-app-action-sidebar-thread-kind="local" data-app-action-sidebar-thread-id="local:${id}">当前对话</div></article>
    <button id="account">账户</button></nav></aside><main><button id="send">发送</button></main></div>`);
  const send = page.locator('#send');
  const usage = page.locator('#neri-usage');
  const original = await send.boundingBox();
  await tick();
  assert.equal(await usage.count(),1);
  await usage.locator('summary').click();
  assert.match(await usage.locator('section').innerText(),/80%/);
  assert.deepEqual(await send.boundingBox(),original);
  for (const [width,height,theme] of [[260,720,'light'],[185,350,'dark'],[120,600,'light'],[260,200,'dark'],[280,700,'dark']]) {
    await page.emulateMedia({colorScheme:theme});
    await page.setViewportSize({width:width+400,height});
    await page.locator('nav').evaluate((n,w)=>n.style.width=w+'px',width);
    await tick();
    assert.equal(await usage.count(),Number(width>=150 && height>=260));
    assert(await page.locator('nav').evaluate(n=>n.scrollHeight<=n.clientHeight && n.scrollWidth<=n.clientWidth));
    for(const locator of [send,page.locator('#account')]) await locator.click({trial:true,timeout:1500});
  }
  const row = page.locator('[data-app-action-sidebar-thread-active]');
  await row.evaluate(el=>el.setAttribute('data-app-action-sidebar-thread-active','false'));
  await tick();
  assert.equal(await usage.count(),0);
  await row.evaluate(el=>el.setAttribute('data-app-action-sidebar-thread-active','true'));
  await page.keyboard.press('Control+Alt+w');
  await tick();
  await page.locator('label:has(#usage)').click();
  await tick();
  assert.equal(await usage.count(),0);
  settings.updateConfig({nativeStyle:false,showUsage:true});
  await tick();
  assert(await page.evaluate(()=>document.documentElement.hasAttribute('data-codex-prism')));
  settings.updateConfig({nativeStyle:true});
  await tick();
  assert(!await page.evaluate(()=>document.documentElement.hasAttribute('data-codex-prism')));
  assert.equal(await usage.count(),1);
  assert.deepEqual(errors,[]);
  await bridge.stop();
  assert.equal(await usage.count(),0);
  console.log('Usage parsing, sidebar geometry, hit testing, preferences, mode switching and cleanup passed');
} finally {
  await browser.close();
  server.close();
  await rm(home,{recursive:true,force:true});
}
