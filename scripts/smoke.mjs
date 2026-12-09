import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { strict as assert } from 'node:assert';
import { chromium } from 'playwright-core';

const root=fileURLToPath(new URL('../',import.meta.url));
const apiDir=fileURLToPath(new URL('../apps/api/',import.meta.url));
const webDir=fileURLToPath(new URL('../apps/web/',import.meta.url));
const webRequire=createRequire(new URL('../apps/web/package.json',import.meta.url));
const children=[];const logs=[];
function run(file,args,cwd,env){
  const child=spawn(file,args,{cwd,env:{...process.env,...env},windowsHide:true,stdio:['ignore','pipe','pipe']});
  for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>logs.push(chunk.toString()));
  children.push(child);return child;
}
async function wait(url){
  const deadline=Date.now()+180_000;
  while(Date.now()<deadline){
    try{if((await fetch(url,{signal:AbortSignal.timeout(2000)})).ok)return;}catch{}
    if(children.some(child=>child.exitCode!==null))throw new Error('A verification server exited');
    await new Promise(resolve=>setTimeout(resolve,300));
  }
  throw new Error('Verification server did not become ready');
}
let browser;
try{
  const apiChild=run(process.execPath,[`${apiDir}dist/src/main.js`],apiDir,{PORT:'3101',NODE_ENV:'test',WEB_ORIGIN:'http://localhost:3100',STORAGE_DRIVER:'local'});
  await wait('http://127.0.0.1:3101/api/v1/health/ready');
  run(process.execPath,[webRequire.resolve('next/dist/bin/next'),'start','--hostname','127.0.0.1','--port','3100'],webDir,{NODE_ENV:'production',API_BASE_URL:'http://127.0.0.1:3101/api/v1',NEXT_TELEMETRY_DISABLED:'1'});
  await wait('http://127.0.0.1:3100');
  const installedChrome='C:/Program Files/Google/Chrome/Application/chrome.exe';
  const executablePath=process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ?? (process.platform==='win32'&&existsSync(installedChrome)?installedChrome:undefined);
  browser=await chromium.launch({headless:true,executablePath});
  const page=await browser.newPage({viewport:{width:1440,height:1000}});
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto('http://127.0.0.1:3100');
  await page.getByRole('heading',{level:1,name:'Every game has a crowd.'}).waitFor();
  assert.equal((await page.goto('http://127.0.0.1:3100/waitlist')).url(),'http://127.0.0.1:3100/');
  await page.goto('http://127.0.0.1:3100/arena');
  await page.getByRole('heading',{name:'Arena',exact:true}).waitFor();
  await page.locator('.arena-empty, .public-event-grid').first().waitFor();
  assert.equal(await page.locator('.sidebar a[href="/admin"]').count(),0);
  assert.equal(await page.getByRole('link',{name:'Arena',exact:true}).getAttribute('aria-current'),'page');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(()=>document.activeElement?.textContent),'Skip to content');
  await page.keyboard.press('Enter');assert.equal(await page.locator('main').evaluate(el=>document.activeElement===el),true);
  await page.locator('main').evaluate(el=>el.blur());
  await mkdir(`${root}.local/verification`,{recursive:true});
  await page.screenshot({path:`${root}.local/verification/desktop.png`,fullPage:true});
  for(const route of ['/competitions','/dashboard','/teams','/organiser','/admin','/sign-in']){
    const response=await page.goto(`http://127.0.0.1:3100${route}`);assert.equal(response.status(),200);assert.equal(await page.locator('h1').count(),1);
  }
  const missing=await page.goto('http://127.0.0.1:3100/not-a-real-route');assert.equal(missing.status(),404);await page.getByRole("heading",{level:1,name:"Page not found."}).waitFor();
  await page.setViewportSize({width:390,height:844});await page.goto('http://127.0.0.1:3100/arena');
  await page.getByRole('heading',{name:'Arena',exact:true}).waitFor();
  await page.locator('.arena-empty, .public-event-grid').first().waitFor();
  assert.equal(await page.locator('.sidebar a[href="/admin"]').count(),0);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'Mobile layout overflows horizontally');
  for(const link of await page.locator('a').all())if(await link.isVisible())assert.ok((await link.textContent())?.trim() || await link.getAttribute('aria-label'),'A visible link has no accessible name');
  await page.screenshot({path:`${root}.local/verification/mobile.png`,fullPage:true});
  await page.getByRole('button',{name:'Menu',exact:true}).click();
  await page.getByRole('navigation',{name:'Primary'}).getByRole('link',{name:'Inbox'}).click();
  await page.getByRole('heading',{name:'Sign in to continue'}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Menu',exact:true}).getAttribute('aria-expanded'),'false');
  await page.getByRole('link',{name:'Sign in',exact:true}).click();
  await page.waitForURL(url=>url.pathname==='/sign-in' && url.searchParams.get('next')==='/notifications');
  await page.goto('http://127.0.0.1:3100/arena');
  const denied=await fetch('http://127.0.0.1:3101/api/v1/media/00000000-0000-4000-8000-000000000001');assert.equal(denied.status,401);
  const stopped=new Promise(resolve=>apiChild.once('exit',resolve));apiChild.kill('SIGTERM');await stopped;
  await page.reload();await page.getByText('Updates temporarily unavailable',{exact:true}).waitFor();
  assert.deepEqual(errors,[]);
  console.log('PASS: production web → API → PostgreSQL; all routes; access states; keyboard skip link; loaded mobile layout; accessible link names; visible backend-outage state; no browser runtime errors');
}catch(error){console.error(logs.join('').slice(-5000));throw error;}
finally{
  if(browser)await browser.close();
  for(const child of children){
    if(child.exitCode!==null)continue;
    const exited=new Promise(resolve=>child.once('exit',resolve));child.kill('SIGTERM');
    await Promise.race([exited,new Promise(resolve=>setTimeout(resolve,5000))]);
    if(child.exitCode===null)child.kill('SIGKILL');
  }
}
