import test from 'node:test';
import assert from 'node:assert/strict';
import * as ui from '../docs/engine.mjs';
import * as server from '../supabase/functions/game/engine.mjs';
const tiles=[...Array.from({length:13},(_,i)=>({id:'r'+(i+1),c:'red',n:i+1})),{id:'j',c:'joker',n:0},{id:'k',c:'joker',n:0},{id:'b4',c:'blue',n:4},{id:'o4',c:'orange',n:4}];
const by=Object.fromEntries(tiles.map(t=>[t.id,t]));
for(const [label,engine] of [['client',ui],['server',server]]){
 test(label+' exact ascending run order',()=>{assert.equal(engine.tileValue(['r2','r3','r4','r5'],by),14);for(const ids of [['r2','r3','r5','r4'],['r5','r4','r3','r2'],['r2','r3','r5'],['r2','r4','r3']])assert.equal(engine.tileValue(ids,by),null);});
 test(label+' joker occupies exact position and bounds',()=>{assert.equal(engine.tileValue(['r2','j','r4','r5'],by),14);assert.equal(engine.tileValue(['j','r3','r4'],by),9);assert.equal(engine.tileValue(['r11','r12','j'],by),36);assert.equal(engine.tileValue(['r2','r4','j'],by),null);assert.equal(engine.tileValue(['j','r1','r2'],by),null);assert.equal(engine.tileValue(['r12','r13','j'],by),null);assert.equal(engine.tileValue(['r2','j','k','r5'],by),14);});
 test(label+' same-number color order remains unrestricted',()=>{for(const ids of [['r4','b4','o4'],['o4','r4','b4'],['b4','o4','r4']])assert.equal(engine.tileValue(ids,by),12);});
 test(label+' invalid meld rejected and correct meld accepted',()=>{let s=engine.createRoom('tiles','a','A');s=engine.applyAction(s,'b',{type:'join',name:'B'});s=engine.applyAction(s,'a',{type:'start'});const i=s.turn,id=s.players[i].id;s.data.hands[i]=['r8','r9','r10','r11','r2'].map(k=>by[k]);const before=structuredClone(s);assert.throws(()=>engine.applyAction(s,id,{type:'meld',groups:[['r8','r9','r11','r10']]}),/유효하지/);assert.deepEqual(s,before);s=engine.applyAction(s,id,{type:'meld',groups:[['r8','r9','r10','r11']]});assert.equal(s.data.hands[i].length,1);assert.equal(s.turn,1-i);});
}
