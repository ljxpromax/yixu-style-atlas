import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import helpers from '../desktop/protocol-path.cjs';
test('desktop protocol only serves packaged assets on its own origin',()=>{
 const root=path.resolve('sample-renderer');
 assert.equal(helpers.resolveAsset(root,'yixu://app/'),path.join(root,'index.html'));
 assert.equal(helpers.resolveAsset(root,'yixu://app/models/config.json'),path.join(root,'models/config.json'));
 for(const url of ['https://app/','yixu://other/a','yixu://user:pass@app/','yixu://app/a%2f..%2fsecret','yixu://app/%5csecret','yixu://app/C:/secret','yixu://app/%00'])assert.equal(helpers.resolveAsset(root,url),null,url);
});
