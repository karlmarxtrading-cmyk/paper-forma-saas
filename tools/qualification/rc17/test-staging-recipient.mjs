import assert from 'node:assert/strict';
import {test} from 'node:test';
import {isStagingRecipient} from './staging-recipient.mjs';

test('Mailpit reserved synthetic recipient accepted',()=>{
    assert.equal(isStagingRecipient('qa+rc17-1@paperforma.invalid'),true);
});
test('other destinations and malformed input rejected before browser actions',()=>{
    for(const input of [undefined,'qa@example.test','qa@example.com','qa@paperforma.invalid.example','qa@paperforma.invalid\n','qa@paperforma.invalid,second@paperforma.invalid']){
        assert.equal(isStagingRecipient(input),false);
    }
});
