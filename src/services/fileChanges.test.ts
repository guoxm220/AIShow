import {expect,it} from 'vitest';
import {PendingFileChanges} from './fileChanges';
it('merges paths per root without losing independent roots',()=>{
 const pending=new PendingFileChanges();
 pending.add({rootId:'a',paths:['one'],kind:'Modify'});
 pending.add({rootId:'b',paths:['other'],kind:'Modify'});
 pending.add({rootId:'a',paths:['two','one'],kind:'Modify'});
 expect(pending.take('a')?.paths).toEqual(['one','two']);
 expect(pending.take('b')?.paths).toEqual(['other']);
 expect(pending.take('a')).toBeUndefined();
});
