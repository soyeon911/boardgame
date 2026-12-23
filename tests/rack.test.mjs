import test from 'node:test';
import assert from 'node:assert/strict';
import {sortRack} from '../docs/rack.mjs';
const hand = [{id:'b',c:'blue',n:7},{id:'a',c:'red',n:10},{id:'j',c:'joker',n:0},{id:'d',c:'red',n:2},{id:'e',c:'black',n:7},{id:'f',c:'orange',n:7},{id:'g',c:'red',n:7},{id:'h',c:'red',n:7}];
const ids = tiles=>tiles.map(t=>t.id);
test('color sort groups colors, ascending numeric order and joker last',()=>{assert.deepEqual(ids(sortRack(hand,'color')),['d','g','h','a','b','e','f','j']);});
test('number sort groups same numbers, stable color order and joker last',()=>{assert.deepEqual(ids(sortRack(hand,'number')),['d','g','h','b','e','f','a','j']);});
test('sorting does not mutate hand, discard duplicate tiles or lose selected IDs',()=>{const snapshot=structuredClone(hand);const sorted=sortRack(hand,'number');assert.deepEqual(hand,snapshot);assert.equal(new Set(ids(sorted)).size,hand.length);assert(sorted.includes(hand[0]));assert.deepEqual(sortRack([],'number'),[]);});
