// Isolated loopback only. The caller seeds a synthetic verified account for each role.
import assert from 'node:assert/strict';
export async function staffFlow({browser,pageFor,go,postUser,submit,workspace,fixture,observed,screenshot,base,password,runId}) {
    assert.equal(new URL(base).hostname,'127.0.0.1');
    const member='member-'+runId+'@example.test', owner='owner-'+runId+'@example.test';
    fixture('seed',owner);
    fixture('staff-role',owner);
    const mc=await browser.createBrowserContext(), sc=await browser.createBrowserContext();
    try {
        const memberPage=await pageFor(mc), staff=await pageFor(sc);
        await go(staff,'/login');await postUser(staff,'/login',{email:owner,password});
        const cases = [
            {method:'anz-malvin',lang:'en',currency:'NZD',amount:'20.00',action:'APPROVED',width:1366},
            {method:'bca-malvin',lang:'id',currency:'IDR',amount:'200000.00',action:'APPROVED',width:320},
            {method:'bca-mursofi',lang:'id',currency:'IDR',amount:'200000.00',action:'APPROVED',width:390},
            {method:'anz-malvin',lang:'en',action:'REJECTED',width:1366},
            {method:'bca-mursofi',lang:'id',action:'NEEDS_CLARIFICATION',width:390},
        ];
        for(const [index,item] of cases.entries()){
            const context=index===0 ? mc : await browser.createBrowserContext();
            const user=index===0 ? memberPage : await pageFor(context);
            const email=index===0 ? member : 'review-'+index+'-'+runId+'@example.test';
            if(index<2){
                await go(user,'/register?lang='+item.lang);
                await postUser(user,'/register',{name:'Review QA',email,password,password_confirmation:password});
                await submit(user,'/logout');
            }else fixture('seed',email);
            await go(user,'/login?lang='+item.lang);await postUser(user,'/login',{email,password});
            await go(user,'/upgrade');
            await user.click('input[value="'+item.method+'"]');await submit(user,'/premium/requests');
            const order=new URL(user.url()).pathname;
            assert.match(order,/^\/orders\/[\da-f-]{36}$/);
            const bank=await user.$eval('.bank-number',el=>el.textContent.trim());
            assert.ok(bank.length>1);
            assert.equal(await go(user,'/workspace/access'),403);observed('claimRemainsFree',{method:item.method});
            await staff.setViewport({width:item.width,height:820});
            assert.equal(await go(staff,'/admin/payments?lang='+item.lang+'&q='+encodeURIComponent(email)),200);
            const opener=await staff.$eval('.operation [name=status][value="'+item.action+'"]',el=>{
                const summary=el.closest('details').querySelector('summary'); summary.focus(); return summary.textContent.trim();
            });
            await staff.keyboard.press('Enter');
            if(index===0){
                await staff.waitForSelector('dialog[open]');
                await staff.keyboard.press('Escape');
                await staff.waitForFunction(()=>document.activeElement?.matches('.operation > summary'));
                await staff.keyboard.press('Enter');
            }
            const review='dialog[open]';
            await staff.waitForSelector(review,{visible:true});
            assert.equal(await staff.$eval(review+' h2',el=>el.textContent.trim()),opener);
            assert.equal(await staff.$eval('html',el=>el.lang),item.lang);
            const form=review+(item.action==='APPROVED'?' form:not(.alternative)':' form.alternative');
            await screenshot(staff,'review-'+index+'-'+item.lang);
            if(item.action==='APPROVED'){
                const state=await staff.$eval(form,el=>({
                    currency:el.elements.credited_currency.value, amount:el.elements.credited_amount.value,
                    fixed:el.elements.credited_currency.type==='hidden'&&el.elements.settlement_account.type==='hidden',
                    optional:!el.elements.reason.required, checked:el.elements.bank_verified.checked,
                    hasDate:!!el.elements.credited_date, blank:el.elements.statement_ref.value==='',
                    text:el.closest('dialog').innerText,button:el.querySelector('button').textContent.trim(),
                    checkboxWidth:el.elements.bank_verified.getBoundingClientRect().width,
                    fits:el.closest('dialog').scrollWidth<=el.closest('dialog').clientWidth+1,
                }));
                assert.equal(state.currency,item.currency); assert.equal(state.amount,item.amount);
                assert.ok(state.fixed&&state.optional&&!state.checked&&!state.hasDate&&state.blank&&state.fits);
                assert.ok(state.checkboxWidth>=16&&state.checkboxWidth<48);
                assert.ok(state.text.includes(bank)); assert.equal(state.button,item.lang==='id'?'Setujui pembayaran':'Approve payment');
                await staff.type(form+' [name=statement_ref]','SYNTHETIC-BANK-'+index+'-'+runId);
                assert.equal(await staff.$eval(form,el=>el.checkValidity()),false);
                await staff.focus(form+' [name=bank_verified]'); await staff.keyboard.press('Space');
                assert.equal(await staff.$eval(form,el=>el.checkValidity()),true);
            }else{
                assert.ok(await staff.$eval(form,el=>el.elements.reason.required&&!el.checkValidity()&&!el.elements.bank_verified));
                await staff.type(form+' textarea','Synthetic review reason');
            }
            await Promise.all([staff.waitForNavigation(),staff.click(form+(item.action==='APPROVED'?' button':' button[value="'+item.action+'"]'))]);
            assert.equal(new URL(staff.url()).pathname,'/admin/payments');
            await staff.waitForSelector('main [role=status]',{visible:true});
            assert.equal(fixture('read',email).premium,item.action==='APPROVED');
            observed('review-'+item.action,{method:item.method,locale:item.lang,width:item.width});
            if(item.action==='APPROVED'){
                await go(user,'/account');
                await workspace(user,index===0?'settledMemberStudio':'studioOneClick-'+item.method);
            }
            if(index!==0) await context.close();
        }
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
        await screenshot(staff,'suspended-320');
        await memberPage.bringToFront();
        await memberPage.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));
        await memberPage.waitForSelector('#pf-access-dialog[open]');
        assert.ok((await memberPage.$eval('#editor',e=>e.value)).includes('Local recovery fixture'));
        observed('deniedRestoredTabPreservesDraft');
        const revoked=await pageFor(mc);
        assert.equal(await go(revoked,'/workspace/access'),401);
        await go(revoked,'/workspace/premium');assert.equal(new URL(revoked.url()).pathname,'/login');
        await go(staff,'/admin/users?email='+encodeURIComponent(member));await operation('unsuspend');
        await go(revoked,'/login');await postUser(revoked,'/login',{email:member,password});
        assert.equal(await go(revoked,'/workspace/access'),403);observed('suspendEndsSessionUnsuspendFree');
        await go(staff,'/admin/users?email='+encodeURIComponent(member));await operation('delete');
        await go(staff,'/admin/users?email='+encodeURIComponent(member));
        assert.equal(await staff.$$eval('main tbody th[scope=row]',a=>a.length),0);
        await go(staff,'/admin/audit');await screenshot(staff,'staff-audit');
        observed('hardDeleteWithRetainedAudit');
        await go(staff,'/admin/users?lang=en&email='+encodeURIComponent(owner));
        const grant='form[action$="/compensate"]';
        assert.equal(await staff.$$('form[action$="/reset"]').then(rows=>rows.length),0);
        await staff.$eval(grant,f=>f.closest('details').querySelector('summary').click());
        await staff.type(grant+' textarea','Synthetic owner test');
        await staff.click(grant+' [name=confirm]');
        await screenshot(staff,'manual-owner');
        await Promise.all([staff.waitForNavigation(),staff.click(grant+' button')]);
        assert.equal(new URL(staff.url()).searchParams.get('email'),owner);
        assert.equal(fixture('read',owner).premium,true);
        await go(staff,'/account');
        await screenshot(staff,'owner-active');await workspace(staff,'ownerManualStudio');
    } finally {await mc.close();await sc.close();}
}
