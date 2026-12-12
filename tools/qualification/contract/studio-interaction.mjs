// Check delivered browser events in the authenticated Studio, including editable fields.
import assert from 'node:assert/strict';

export async function checkStudioInteraction(page, firefox) {
    async function delivered(selector) {
        await page.focus(selector);
        await page.evaluate(()=>window.addEventListener('keydown',event=>{
            window.lastDeliveredKey={key:event.key, trusted:event.isTrusted, prevented:event.defaultPrevented};
        },{once:true}));
        await page.keyboard.press('F12');
        return page.evaluate(()=>window.lastDeliveredKey);
    }
    const content = await delivered('.ws-bar[data-pf-guard]');
    assert.deepEqual(await delivered('#src-menu-btn'),{key:'F12',trusted:true,prevented:false});
    const editor = await delivered('#editor');
    assert.deepEqual(content,{key:'F12',trusted:true,prevented:true});
    assert.deepEqual(editor,{key:'F12',trusted:true,prevented:false});
    const browserResult={content,editor};
    if (firefox) return browserResult;
    const client = await page.createCDPSession();
    const context = page.browserContext();
    try {
        await context.overridePermissions(new URL(page.url()).origin,['clipboard-read','clipboard-write']);
        const chord = async key => {
            await page.keyboard.down('Control');
            try { await page.keyboard.press(key); } finally { await page.keyboard.up('Control'); }
        };
        await page.type('#editor','PaperForma clipboard fixture');
        await chord('a');await chord('c');
        assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'PaperForma clipboard fixture');
        await chord('x');await page.waitForFunction(()=>document.querySelector('#editor').value==='');
        await chord('v');await page.waitForFunction(()=>document.querySelector('#editor').value==='PaperForma clipboard fixture');
        await chord('z');await page.waitForFunction(()=>document.querySelector('#editor').value==='');
        await chord('y');await page.waitForFunction(()=>document.querySelector('#editor').value==='PaperForma clipboard fixture');
        await client.send('Input.imeSetComposition',{text:'日本',selectionStart:2,selectionEnd:2});
        await client.send('Input.insertText',{text:'日本'});
        assert.ok((await page.$eval('#editor',e=>e.value)).endsWith('日本'));
        await chord('a');await page.keyboard.press('Backspace');
        browserResult.nativeClipboardUndoRedoAndComposition=true;
    } finally { await client.detach(); }
    return browserResult;
}
