import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { strict as assert } from 'node:assert';
import { randomBytes, generateKeyPairSync } from 'node:crypto';
import { chromium } from 'playwright-core';

// Loopback-only UI/BFF fixture. Native API tests separately verify real signatures,
// session grants, nonce/counter replay prevention and PostgreSQL records.
const root=fileURLToPath(new URL('../',import.meta.url));
const webDir=fileURLToPath(new URL('../apps/web/',import.meta.url));
const requireWeb=createRequire(new URL('../apps/web/package.json',import.meta.url));
const origin='http://localhost:3300';
const token='s'.repeat(43);
let verified=false, available=true, capabilities=['admin:access','staff:read','audit:read','staff:manage'];
let challenge, until; let assigned=false; let governedOrg=null;let governedTitle=false;let governedStaff=false;let recoveryState='pending';
const credentialId=randomBytes(32);
const fixture=createServer(async (req,res)=>{
  const url=new URL(req.url,'http://127.0.0.1:3301');
  const path=url.pathname.replace('/api/v1/admin/','');
  const reply=(body,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(body));};
  if(!available)return reply({error:{message:'Unavailable'}},503);
  if(req.headers.authorization!==`Bearer ${token}`)return reply({error:{message:'Access denied'}},403);
  if(url.pathname.startsWith('/api/v1/governance/')){
    if(!verified)return reply({error:{message:'Verify your passkey'}},403);
    const part=url.pathname.replace('/api/v1/governance/','');
    if(part==='platform'||part==='workspace')return reply({verified,organisations:governedOrg?[{...governedOrg,canManage:true,titles:governedTitle?[{id:'title-grant',gameId:'00000000-0000-4000-8000-000000000020',name:'Test title'}]:[],staff:governedStaff?[{id:'org-grant',userId:'00000000-0000-4000-8000-000000000004',name:'New reviewer',capability:'organisation:manage'}]:[]}]:[],tournaments:[{id:'00000000-0000-4000-8000-000000000050',name:'Test event',matches:[{id:'00000000-0000-4000-8000-000000000051',ordinal:1,state:'scheduled'}],staff:[]}],titles:[{id:'00000000-0000-4000-8000-000000000020',name:'Test title'}],people:[{id:'00000000-0000-4000-8000-000000000004',name:'New reviewer'}],recoveries:[{id:'00000000-0000-4000-8000-000000000030',userId:'00000000-0000-4000-8000-000000000004',name:'Recovery requester',state:recoveryState,publicKeyHash:'a'.repeat(64),credentials:[{id:'test-passkey',publicKeyHash:'b'.repeat(64)}],expiresAt:new Date(Date.now()+86400000).toISOString()}]});
    let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw);
    if(part==='people')return reply({items:[{id:'00000000-0000-4000-8000-000000000004',name:'New reviewer'}]});
    if(part==='command'){
      if(body.action==='organisation_create')governedOrg={id:'00000000-0000-4000-8000-000000000040',name:body.name,slug:body.slug,status:'pending'};
      if(body.action==='organisation_approve')governedOrg.status='approved';
      if(body.action==='organisation_suspend')governedOrg.status='suspended';
      if(body.action==='organisation_restore')governedOrg.status='approved';
      if(body.action==='title_allow')governedTitle=true;
      if(body.action==='resource_grant')governedStaff=true;
      if(body.action==='recovery_decide')recoveryState='approved';
      return reply({changed:true});
    }
    return reply({error:{message:'Not found'}},404);
  }
  if(path==='access')return reply({user:{displayName:'Test operator'},capabilities,verified,verifiedUntil:until,sessionExpiresAt:new Date(Date.now()+900000).toISOString()});
  if(path==='verify/options'){
    challenge=randomBytes(32).toString('base64url');
    return reply({challengeId:'00000000-0000-4000-8000-000000000001',options:{challenge,rpId:'localhost',timeout:60000,userVerification:'required',allowCredentials:[{id:credentialId.toString('base64url'),type:'public-key'}]}});
  }
  if(path==='verify'){
    let raw='';for await(const chunk of req)raw+=chunk;
    const body=JSON.parse(raw);
    assert.equal(body.response.id,credentialId.toString('base64url'));
    const client=JSON.parse(Buffer.from(body.response.response.clientDataJSON,'base64url').toString());
    assert.equal(client.challenge,challenge);assert.equal(client.origin,origin);
    assert.ok(body.response.response.signature);
    verified=true;until=new Date(Date.now()+300000).toISOString();return reply({verified,verifiedUntil:until});
  }
  if(!verified)return reply({error:{message:'Verify passkey'}},403);
  if(path==='overview')return reply({counts:{teams:12,tournaments:3,matches:18,organisations:2},generatedAt:new Date().toISOString()});
  if(path==='staff/search')return reply({items:[{id:'00000000-0000-4000-8000-000000000004',displayName:'New reviewer'}]});
  if(path==='staff/grant'){assigned=true;return reply({changed:true});}
  if(path==='staff/revoke'){assigned=false;return reply({changed:true});}
  if(path==='staff'&&!capabilities.includes('staff:read'))return reply({error:{message:'Access denied'}},403);
  if(path==='staff')return reply({items:[{id:'grant-1',userId:'00000000-0000-4000-8000-000000000002',displayName:'Test operator',capability:'admin:access',platformScope:true,teamId:null,tournamentId:null,organisationId:null,createdAt:new Date().toISOString()}].concat(assigned?[{id:'00000000-0000-4000-8000-000000000005',userId:'00000000-0000-4000-8000-000000000004',displayName:'New reviewer',capability:'audit:read',platformScope:true,teamId:null,tournamentId:null,organisationId:null,createdAt:new Date().toISOString()}]:[]),limit:20,offset:Number(url.searchParams.get('offset')??0)});
  if(path==='activity')return reply({items:[{id:'event-1',action:'staff.passkey_verified',resourceType:'auth_session',resourceId:'00000000-0000-4000-8000-000000000003',createdAt:new Date().toISOString()}],limit:20,offset:0});
  return reply({error:{message:'Not found'}},404);
});
let child,browser,page;const logs=[];
try{
  await new Promise(resolve=>fixture.listen(3301,'127.0.0.1',resolve));
  child=spawn(process.execPath,[requireWeb.resolve('next/dist/bin/next'),'start','--hostname','127.0.0.1','--port','3300'],{cwd:webDir,env:{...process.env,NODE_ENV:'production',WEB_ORIGIN:origin,API_BASE_URL:'http://127.0.0.1:3301/api/v1',NEXT_TELEMETRY_DISABLED:'1'},windowsHide:true,stdio:['ignore','pipe','pipe']});
  for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>logs.push(chunk.toString()));
  let ready=false;for(let i=0;i<100;i++){try{if((await fetch(`${origin}/admin`)).ok){ready=true;break;}}catch{}if(child.exitCode!==null)break;await new Promise(resolve=>setTimeout(resolve,300));}
  assert.ok(ready,'Admin verification server did not start');
  const chrome='C:/Program Files/Google/Chrome/Application/chrome.exe';
  browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE??(process.platform==='win32'&&existsSync(chrome)?chrome:undefined)});
  const context=await browser.newContext({viewport:{width:1440,height:1000}});
  page=await context.newPage();const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto(`${origin}/admin`);await page.getByRole('heading',{name:'Staff sign-in.'}).waitFor();
  assert.equal(await page.getByRole('navigation',{name:'Primary',exact:true}).count(),0);
  assert.equal((await context.request.get(`${origin}/api/admin/overview`)).status(),401);
  await context.addCookies([{name:'immortalz_session',value:'p'.repeat(43),url:origin,httpOnly:true,secure:true,sameSite:'Strict'}]);
  await page.reload();await page.getByRole('heading',{name:'Staff access required.'}).waitFor();
  await context.addCookies([{name:'immortalz_session',value:token,url:origin,httpOnly:true,secure:true,sameSite:'Strict'}]);
  await page.reload();await page.getByRole('heading',{name:'Verify staff access.'}).waitFor();
  assert.ok(!(await page.content()).includes('Platform records'));
  const csrf=await context.request.post(`${origin}/api/admin/verify`,{headers:{Origin:'https://untrusted.example'},data:{}});assert.equal(csrf.status(),403);
  assert.equal((await context.request.post(`${origin}/api/admin/verify`,{headers:{Origin:origin},data:{padding:'x'.repeat(25000)}})).status(),413);
  assert.equal((await context.request.post(`${origin}/api/admin/grants`,{headers:{Origin:origin},data:{}})).status(),404);
  const cdp=await context.newCDPSession(page);await cdp.send('WebAuthn.enable');
  const {authenticatorId}=await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}});
  const pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  await cdp.send('WebAuthn.addCredential',{authenticatorId,credential:{credentialId:credentialId.toString('base64'),isResidentCredential:true,rpId:'localhost',privateKey:pair.privateKey.export({type:'pkcs8',format:'der'}).toString('base64'),userHandle:randomBytes(16).toString('base64'),signCount:0}});
  await page.getByRole('button',{name:'Verify passkey', exact:true}).click();
  const prompt = page.getByRole('button',{name:'Open passkey prompt'});
  await prompt.waitFor();
  assert.equal(verified, false);
  const issuedChallenge = challenge;
  await page.evaluate(() => {
    const get = navigator.credentials.get.bind(navigator.credentials);
    Object.defineProperty(navigator.credentials, 'get', {configurable:true, value: (...args) => {
      Object.defineProperty(navigator.credentials, 'get', {configurable:true, value:get});
      throw new DOMException('Dismissed', 'NotAllowedError');
    }});
  });
  await prompt.click();
  await page.getByText(/Passkey approval did not finish/).waitFor();
  assert.equal(verified, false);
  await prompt.click();
  await page.getByRole('heading',{name:'Control room.',exact:true}).waitFor();
  assert.equal(challenge, issuedChallenge);
  assert.equal(await page.getByRole('navigation',{name:'Administration'}).getByRole('link',{name:'Overview',exact:true}).getAttribute('aria-current'),'page');
  assert.ok(!(await page.content()).includes(token));
  await mkdir(`${root}.local/verification`,{recursive:true});
  await page.screenshot({path:`${root}.local/verification/admin-desktop.png`,fullPage:true});
  await page.goto(`${origin}/admin/staff`);
  await page.getByLabel('Find an account').fill('New reviewer');await page.getByRole('button',{name:'Search',exact:true}).click();
  await page.getByLabel('Account',{exact:true}).selectOption('00000000-0000-4000-8000-000000000004');
  await page.getByLabel('Permission',{exact:true}).selectOption('audit:read');await page.getByLabel('Reason',{exact:true}).fill('Assign audit reviewer');await page.getByRole('button',{name:'Assign permission'}).click();
  const row=page.locator('tbody tr').filter({hasText:'New reviewer'});await row.waitFor();await row.getByRole('button',{name:'Revoke',exact:true}).click();await row.getByLabel('Revocation reason').fill('Remove audit reviewer');await row.getByRole('button',{name:'Confirm revoke'}).click();await row.waitFor({state:'detached'});
  for(const width of [320,390,768,1440]){
    await page.setViewportSize({width,height:1000});
    for(const [route,heading] of [['','Control room.'],['/staff','Staff access.'],['/activity','Activity.']]){
      await page.goto(`${origin}/admin${route}`);await page.getByRole('heading',{name:heading,exact:true}).waitFor();
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`${width}px ${route} overflows`);
      if (route === '/staff' && width <= 390) {
        const grants = page.getByRole('region',{name:'Staff permission records'});
        assert.ok(await grants.evaluate(el=>el.scrollWidth<=el.clientWidth),'Grant actions require horizontal scrolling');
      }
    }
  }
  await page.setViewportSize({width:390,height:844});await page.goto(`${origin}/admin`);await page.getByRole('button',{name:'Staff menu'}).click();await page.getByRole('navigation',{name:'Administration'}).waitFor();await page.getByRole('button',{name:'Close menu'}).click();await page.getByRole('heading',{name:'Control room.',exact:true}).waitFor();
  await page.screenshot({path:`${root}.local/verification/admin-mobile.png`,fullPage:true});
  await page.goto(`${origin}/admin/governance`);await page.getByRole('heading',{name:'Governance.',exact:true}).waitFor();
  await page.getByText('Create an organisation',{exact:true}).click();
  const createForm=page.getByRole('button',{name:'Create organisation',exact:true}).locator('..');
  await createForm.getByLabel('Name',{exact:true}).fill('Governance UI test');await createForm.getByLabel('Public slug').fill('governance-ui-test');await createForm.getByLabel('Owner').selectOption('00000000-0000-4000-8000-000000000004');await createForm.getByLabel('Reason').fill('Create reviewed organisation');await createForm.getByRole('button').click();
  await page.getByLabel('Organisation',{exact:true}).selectOption('00000000-0000-4000-8000-000000000040');
  const statusForm=page.getByRole('button',{name:'Update status',exact:true}).locator('..');await statusForm.getByLabel('Reason').fill('Approve organisation review');await statusForm.getByRole('button').click();
  const titleForm=page.getByRole('button',{name:'Save title access'}).locator('..');await titleForm.getByLabel('Title',{exact:true}).selectOption('00000000-0000-4000-8000-000000000020');await titleForm.getByLabel('Reason').fill('Allow supported title');await titleForm.getByRole('button').click();
  const lookup=page.getByRole('button',{name:'Find account',exact:true}).locator('..');await lookup.getByLabel('Staff email').fill('reviewer@example.com');await lookup.getByRole('button').click();
  const grantForm=page.getByRole('button',{name:'Assign organisation staff',exact:true}).locator('..');await grantForm.getByLabel('Staff account').selectOption('00000000-0000-4000-8000-000000000004');await grantForm.getByLabel('Reason').fill('Delegate organisation management');await grantForm.getByRole('button').click();
  await page.locator('.admin-activity-list').getByText('New reviewer',{exact:true}).waitFor();
  await page.getByLabel('Tournament',{exact:true}).selectOption('00000000-0000-4000-8000-000000000050');
  const eventPanel=page.getByRole('heading',{name:'Tournament staff',exact:true}).locator('..');const eventLookup=eventPanel.getByRole('button',{name:'Find account',exact:true}).locator('..');await eventLookup.getByLabel('Staff email').fill('reviewer@example.com');await eventLookup.getByRole('button').click();
  const matchForm=page.getByRole('button',{name:'Save match assignment'}).locator('..');await matchForm.getByLabel('Match',{exact:true}).selectOption('00000000-0000-4000-8000-000000000051');await matchForm.getByLabel('Staff account').selectOption('00000000-0000-4000-8000-000000000004');await matchForm.getByLabel('Role',{exact:true}).selectOption('verify');await matchForm.getByLabel('Reason').fill('Assign independent reviewer');await matchForm.getByRole('button').click();
  await page.getByText('Recovery reviews',{exact:true}).click();
  const reviewForm=page.getByRole('button',{name:'Record review',exact:true}).locator('..');await reviewForm.getByLabel('Reason').fill('Identity reviewed independently');await reviewForm.getByRole('button').click();await page.getByRole('heading',{name:'Recovery requester / approved'}).waitFor();
  for(const width of [320,390,768,1440]){await page.setViewportSize({width,height:1000});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`Governance ${width}px overflow`);}
  await page.screenshot({path:`${root}.local/verification/governance-desktop.png`,fullPage:true});
  assert.equal((await context.request.post(`${origin}/api/governance/command`,{headers:{Origin:'https://untrusted.example'},data:{action:'organisation_create'}})).status(),403);
  assert.equal((await context.request.post(`${origin}/api/governance/anything`,{headers:{Origin:origin},data:{}})).status(),404);
  capabilities=[];await page.goto(`${origin}/organiser`);await page.getByRole('heading',{name:'Organiser workspace.',exact:true}).waitFor();await page.getByLabel('Organisation',{exact:true}).selectOption('00000000-0000-4000-8000-000000000040');await page.getByRole('button',{name:'Save profile'}).waitFor();assert.equal(await page.getByRole('navigation',{name:'Administration'}).count(),0);
  capabilities=['admin:access'];await page.goto(`${origin}/admin`);
  assert.equal(await page.getByRole('navigation',{name:'Administration'}).getByRole('link',{name:'Permissions',exact:true}).count(),0);
  await page.goto(`${origin}/admin/staff`);await page.getByRole('heading',{name:'Staff access required.'}).waitFor();
  available=false;await page.goto(`${origin}/admin`);await page.getByRole('heading',{name:'Connection interrupted.'}).waitFor();
  assert.deepEqual(errors,[]);
  console.log('PASS: separate admin/public layouts; sign-in/denied/passkey gates; virtual WebAuthn verification; organisation creation/approval/title authorisation/delegation and recovery review UI; backend-owned counters, staff/activity pages; capability navigation/direct-route denial; 320/390/768/1440px; BFF origin/size/allowlist/token isolation; outage state. Upstream fixture only; no live Turnkey acceptance.');
}catch(error){console.error(logs.join('').slice(-4000));if(page)console.error(await page.locator('main').innerText());throw error;}
finally{if(browser)await browser.close();if(child&&child.exitCode===null){const exited=new Promise(resolve=>child.once('exit',resolve));child.kill('SIGTERM');await Promise.race([exited,new Promise(resolve=>setTimeout(resolve,5000))]);if(child.exitCode===null)child.kill('SIGKILL');}await new Promise(resolve=>fixture.close(resolve));}
