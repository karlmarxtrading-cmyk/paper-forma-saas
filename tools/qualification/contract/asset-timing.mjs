// Synthetic requests use one public asset on our disposable loopback portal.
import assert from 'node:assert/strict';

export async function sampleAssetTiming(page) {
    assert.equal(new URL(page.url()).hostname,'127.0.0.1');
    const client = await page.createCDPSession();
    try {
        await client.send('Network.clearBrowserCache');
        const sample = await page.evaluate(async () => {
            const path = performance.getEntriesByType('resource')
                .map(entry => new URL(entry.name)).find(url => url.origin === location.origin
                    && url.pathname.startsWith('/studio/assets/') && url.pathname.endsWith('.js'));
            if (!path) throw Error('Premium entry asset was not requested');
            const measure = async () => {
                const start = performance.now();
                const response = await fetch(path, {credentials:'same-origin'});
                const ttfbMs = performance.now() - start;
                const bytes = (await response.arrayBuffer()).byteLength;
                return {status:response.status, cache:response.headers.get('Cache-Control'), bytes,
                    ttfbMs, totalMs:performance.now()-start};
            };
            const heapBefore = performance.memory?.usedJSHeapSize ?? null;
            const cold = await measure();
            const repeat = await measure();
            const concurrent = [];
            for (let batch = 0; batch < 3; batch++) {
                concurrent.push(await Promise.all(Array.from({length:4}, measure)));
            }
            return {path:path.pathname, cold, repeat, concurrent, heapBefore,
                heapAfter:performance.memory?.usedJSHeapSize ?? null};
        });
        assert.ok(sample.cold.bytes>0);
        for (const row of [sample.cold,sample.repeat,...sample.concurrent.flat()]) {
            assert.equal(row.status,200);
            assert.equal(row.bytes,sample.cold.bytes);
            assert.doesNotMatch(row.cache ?? '',/private|no-store/);
        }
        return sample;
    } finally { await client.detach(); }
}
