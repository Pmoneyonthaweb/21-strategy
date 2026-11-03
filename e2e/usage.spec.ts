import {expect,test,type Page} from '@playwright/test';
const ADMIN='/owner/0123456789abcdef0123456789abcdef';
async function login(page:Page,username:string,password:string,entry='/'){
  await page.goto(entry);await page.getByLabel('Username').fill(username);await page.getByLabel('Password',{exact:true}).fill(password);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
}
test('owner edits online hours and confirms account deletion; closing all customer tabs pauses the balance',async({page,browser})=>{
  await login(page,'owner','e2e-owner-password-123',ADMIN);
  await expect(page.getByRole('heading',{name:'Dashboard'})).toBeVisible();
  await page.getByRole('button',{name:'New account',exact:true}).click();
  const username=`hours${Date.now().toString(36)}`;
  await page.getByLabel('Username',{exact:true}).fill(username);
  await page.getByLabel(/Hours of access/).fill('1');
  await page.getByRole('button',{name:'Create account',exact:true}).click();
  const secret=page.locator('.sp-secret code');await expect(secret).toBeVisible();
  const password=(await secret.textContent())!.trim();
  await page.getByRole('button',{name:'Done – hide it',exact:true}).click();
  const accounts=await (await page.request.get('/api/admin/accounts')).json();
  const id=accounts.accounts.find((a:{username:string})=>a.username===username).id;
  const context=await browser.newContext();
  let customer=await context.newPage();
  const balance=async()=>((await (await page.request.get(`/api/admin/accounts/${id}`)).json()).account);
  try{
    let staleHeartbeatHandled=false;
    await customer.route('**/api/presence/heartbeat',async route=>{
      const response=await route.fetch();
      if(!staleHeartbeatHandled){
        const body=await response.json();
        await expect(customer.locator('.pad button').first()).toBeEnabled();
        await route.fulfill({response,json:{...body,access:{...body.access,version:0,counting:false,countingUntil:null,serverNow:new Date(Date.now()+1000).toISOString()}}});
        staleHeartbeatHandled=true;
      }else await route.fulfill({response});
    });
    await login(customer,username,password);
    await expect.poll(()=>staleHeartbeatHandled).toBe(true);
    await expect(customer.locator('.pad button').first()).toBeEnabled();
    await expect(customer.getByRole('timer')).toBeVisible();
    await expect.poll(async()=>(await balance()).counting).toBe(true);
    const before=(await balance()).remainingMs;
    // A hidden/background page still has its server-owned stream; visibility is not used for billing.
    await customer.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'hidden'});document.dispatchEvent(new Event('visibilitychange'));});
    await page.bringToFront();
    await page.waitForTimeout(1200);
    const during=(await balance()).remainingMs;
    expect(before-during).toBeGreaterThan(900);
    expect(before-during).toBeLessThan(4000);
    await customer.close();
    await expect.poll(async()=>(await balance()).counting).toBe(false);
    const paused=(await balance()).remainingMs;
    await page.waitForTimeout(800);
    expect((await balance()).remainingMs).toBe(paused);
    customer=await context.newPage();await customer.goto('/');
    await expect.poll(async()=>(await balance()).counting).toBe(true);
    await expect(customer.getByRole('timer')).toBeVisible();
    await page.getByRole('row',{name:new RegExp(username)}).getByRole('button',{name:'Open',exact:true}).click();
    const panel=page.locator('.sp-detail');
    await panel.getByLabel('Hours to adjust',{exact:true}).fill('0.5');
    const prior=(await balance()).remainingMs;
    await panel.getByRole('button',{name:'Add hours',exact:true}).click();
    await expect.poll(async()=>(await balance()).remainingMs).toBeGreaterThan(prior+1790000);
    await expect(panel.getByRole('button',{name:'Add hours',exact:true})).toBeEnabled();
    const added=(await balance()).remainingMs;
    await panel.getByLabel('Hours to adjust',{exact:true}).fill('0.25');
    await panel.getByRole('button',{name:'Remove hours',exact:true}).click();
    await expect.poll(async()=>(await balance()).remainingMs).toBeLessThan(added-899000);
    await expect(panel.getByRole('button',{name:'Remove hours',exact:true})).toBeEnabled();
    await panel.getByRole('button',{name:'Delete account',exact:true}).click();
    const confirm=panel.getByRole('group',{name:'Confirm account deletion',exact:true});
    await expect(confirm.getByRole('button',{name:'Permanently delete account',exact:true})).toBeDisabled();
    await confirm.getByRole('button',{name:'Cancel deletion',exact:true}).click();
    expect((await page.request.get(`/api/admin/accounts/${id}`)).status()).toBe(200);
    await panel.getByRole('button',{name:'Delete account',exact:true}).click();
    await panel.getByLabel('Type username to delete',{exact:true}).fill(username);
    await panel.getByRole('button',{name:'Permanently delete account',exact:true}).click();
    await expect(panel).toHaveCount(0);
    await expect(page.getByRole('cell',{name:username,exact:true})).toHaveCount(0);
    expect((await customer.request.get('/api/me')).status()).toBe(401);
    await customer.reload();await expect(customer.getByRole('button',{name:'Sign in',exact:true})).toBeVisible();
  }finally{
    await context.close();
    // Clean up the disposable account if an earlier browser assertion failed.
    await page.request.post(`/api/admin/accounts/${id}/delete`,{data:{username},headers:{'X-Requested-With':'52private',origin:'http://127.0.0.1:3200'}});
    await page.request.post('/api/auth/logout',{headers:{'X-Requested-With':'52private',origin:'http://127.0.0.1:3200'}});
  }
});
