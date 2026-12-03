// Isolated loopback only. The caller seeds a synthetic verified account for each role.
import assert from 'node:assert/strict';
export async function staffFlow({browser,pageFor,go,postUser,submit,workspace,fixture,observed,screenshot,base,password,runId}) {
    assert.equal(new URL(base).hostname,'127.0.0.1');
    const member='member-'+runId+'@example.test', owner='owner-'+runId+'@example.test';
    fixture('seed',member);fixture('seed',owner);
    const recovery=fixture('staff-factor',owner).recovery;
    const mc=await browser.createBrowserContext(), sc=await browser.createBrowserContext();
    try {
        const memberPage=await pageFor(mc), staff=await pageFor(sc);
        await go(memberPage,'/login');await postUser(memberPage,'/login',{email:member,password});
        await go(memberPage,'/upgrade');await memberPage.select('select[name=method]','anz-malvin');await submit(memberPage,'/orders');
        const order=new URL(memberPage.url()).pathname;
        assert.match(order,/^\/orders\/[\da-f-]{36}$/);
        assert.ok((await memberPage.$eval('main',e=>e.innerText)).includes('06-0323-0820265-00'));
        await memberPage.$eval('input[name=transfer_date]',e=>{e.value=new Date().toISOString().slice(0,10);});
        await memberPage.type('[name=sender]','Synthetic Sender');await submit(memberPage,order+'/claim');
        assert.equal(await go(memberPage,'/workspace/access'),403);observed('claimRemainsFree');
        await go(staff,'/login');await postUser(staff,'/login',{email:owner,password});
        const verifiedPost=async(path,fields)=>{
            const result=await staff.evaluate(async(path,fields)=>{
                const csrf=document.querySelector('input[name=_token]').value;
                const res=await fetch(path,{method:'POST',credentials:'same-origin',headers:{Accept:'application/json'},
                    body:new URLSearchParams({_token:csrf,...fields})});
                return {status:res.status,path:new URL(res.url).pathname};
            },path,fields);
            assert.ok([200,201,204].includes(result.status),path+' returned '+result.status);
        };
        await verifiedPost('/two-factor-challenge',{recovery_code:recovery});
        await go(staff,'/account');await verifiedPost('/user/confirm-password',{password});
        await go(staff,'/admin/verify');
        await staff.type('[name=code]',fixture('staff-otp',owner).otp);await submit(staff,'/admin/verify');
        assert.equal(await go(staff,'/admin/payments'),200);
        await staff.select('[name=status]','APPROVED');await staff.select('[name=settlement_account]','anz-060323082026500');
        await staff.type('[name=statement_ref]','SIM-'+runId);await staff.type('[name=reason]','Matched simulated settlement');
        await submit(staff,'/admin/payments/'+order.split('/').at(-1));
        await go(memberPage,'/account');await workspace(memberPage,'settledMemberStudio');
        await go(staff,'/admin/users?email='+encodeURIComponent(member));
        await staff.setViewport({width:320,height:760});
        assert.ok(await staff.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Admin reflow at 320 CSS pixels');
        await staff.focus('form[method=get] input[name=email]');await staff.keyboard.press('Tab');
        assert.equal(await staff.evaluate(()=>document.activeElement.name),'role');
        await screenshot(staff,'admin-users-320');observed('staffKeyboardAnd320Reflow');
        const operation=async(name)=>{
            const path=await staff.$eval('form[action$="/'+name+'"]',form=>{form.closest('details').querySelector('summary').click();return new URL(form.action).pathname;});
            const form='form[action$="/'+name+'"]';
            await staff.type(form+' [name=reason]','Synthetic lifecycle');
            if(name==='delete')await staff.type(form+' [name=email_confirmation]',member);
            await staff.click(form+' [name=confirm]');await submit(staff,path);
            assert.equal(new URL(staff.url()).pathname,'/admin/users');
        };
        await memberPage.type('#editor','Local recovery fixture');
        await operation('suspend');
        await memberPage.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));
        await memberPage.waitForSelector('#pf-access-dialog[open]');
        assert.ok((await memberPage.$eval('#editor',e=>e.value)).includes('Local recovery fixture'));
        observed('deniedRestoredTabPreservesDraft');
        const revoked=await pageFor(mc);
        assert.equal(await go(revoked,'/workspace/access'),401);
        assert.equal(await go(revoked,'/workspace/premium'),401);
        await go(staff,'/admin/users?email='+encodeURIComponent(member));await operation('unsuspend');
        await go(revoked,'/login');await postUser(revoked,'/login',{email:member,password});
        assert.equal(await go(revoked,'/workspace/access'),403);observed('suspendEndsSessionUnsuspendFree');
        await go(staff,'/admin/users?email='+encodeURIComponent(member));await operation('delete');
        await go(staff,'/admin/users?email='+encodeURIComponent(member));
        assert.equal(await staff.$$eval('main article',a=>a.length),0);
        await go(staff,'/admin/audit');await screenshot(staff,'staff-audit');
        observed('hardDeleteWithRetainedAudit');
    } finally {await mc.close();await sc.close();}
}
