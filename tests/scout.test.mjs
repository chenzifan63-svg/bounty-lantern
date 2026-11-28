import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import {route, transport, scanBoard, changes, report, watchOne, eligibility} from '../src/scout.mjs';
import {fixture,clock,settings} from '../src/replay.mjs';

test('fixed origin and operation allowlist',()=>{
  for(const x of ['https://other.test/a','../secret','%2e%2e','a?pay=true','a#x'])assert.throws(()=>route('brief',x));
  assert.throws(()=>route('pay','sample-png'));
  assert.throws(()=>route('board','\nhttp://other.test'));
  assert.equal(route('final','sample-png').origin,'https://make.fun');
  assert.equal(route('final','sample-png').searchParams.get('phase'),'final');
});
test('only bounded public GETs; no redirect or credentials',async()=>{
  let n=0;
  const get=transport({requestLimit:2,fetcher:(u,i)=>{n++;assert.equal(u.origin,'https://make.fun');assert.equal(i.method,'GET');assert.equal(i.credentials,'omit');assert.equal(i.redirect,'error');assert.deepEqual(i.headers,{accept:'application/json'});return new Response('',{status:503});}});
  await assert.rejects(get('board'),/http-503/);assert.equal(n,2);await assert.rejects(get('board'),/request-budget/);
});
test('two-page scan: optional fees are not missing fees',async()=>{
  const b=await scanBoard(transport({fetcher:fixture(0)}),Date.parse(clock(0)));
  assert.equal(b.complete,true);
  assert.deepEqual(Object.fromEntries(b.entries.map(x=>[x.slug,x.decision])),{'sample-paid-game':'paid','sample-png':'eligible','sample-site':'needs-native-record'});
  assert.equal(changes(b).at(0).change,'new');assert.equal(changes(b,b).at(0).change,'unchanged');
});
test('partial pagination and a repeated cursor cannot look like a quiet scan',async()=>{
  const b=await scanBoard(transport({fetcher:fixture(1)}),Date.parse(clock(1)));
  assert.equal(b.complete,false);assert.equal(b.seen,2);
  assert.match(report(b,changes(b),[],clock(1),{at:clock(0)},'en'),/Last complete snapshot preserved/);
  const loop=await scanBoard(async()=>({items:[],next_cursor:'same'}),Date.parse(clock(0)));
  assert.equal(loop.complete,false);assert.match(loop.problem,/cursor/);
});
test('absence of a structured fee is unverified even if the prose says free',()=>{
  const row={slug:'sample-png'};
  assert.equal(eligibility(row,{competition:{slug:row.slug,status:'open'},deliverables:[],checks:[]},'Free'), 'fee-unverified');
});
test('exact entry, practice and hidden final are separate; no-payout outranks a prize ladder',async()=>{
  const get=transport({fetcher:fixture(0)});
  const [p,e]=await Promise.all(settings.watch.map(w=>watchOne(get,w,Date.parse(clock(0)))));
  assert.equal(p.practice.rank,7);assert.equal(p.final.state,'hidden');assert.equal(p.award,'unverified');
  assert.equal(e.award,'no-payout');
  assert.equal((await watchOne(get,{...settings.watch[0],id:'00000000-0000-4000-a000-000000000002'},Date.parse(clock(0)))).practice.state,'not-listed');
});
test('published settlement document confirms exact award despite final-board phase being hidden',async()=>{
  const w=settings.watch[0];
  const get=async op=>op==='detail'?{slug:w.slug,status:'resolved'}:op==='result'?{
    competition:w.slug,in_force:'posted',escrow:{status:'claimable'},posted:{document:{competition:{slug:w.slug},phase:'dev',standings:[{submission_id:w.id,place:3}],leaves:[{awards:[{submission_id:w.id,amount_base_units:'100000'}]}]}}}:{
    phase:{key:op==='practice'?'dev':'final',scores_visible:false},entries:[]};
  const x=await watchOne(get,w,Date.parse(clock(0)));
  assert.equal(x.officialRank,3);assert.equal(x.settlementPhase,'practice');assert.equal(x.award,'confirmed');
});
test('CLI preserves complete snapshot on a partial second run',async t=>{
  const out=await mkdtemp(join(tmpdir(),'lantern-test-'));t.after(()=>rm(out,{recursive:true,force:true}));
  const child=spawn(process.execPath,['src/scout.mjs','--replay','--watch','--interval','1','--runs','2','--out',out],{stdio:'ignore'});
  assert.equal(await new Promise((ok,bad)=>{child.on('error',bad);child.on('exit',ok);}),0);
  assert.match(await readFile(join(out,'latest.md'),'utf8'),/Partial scan/);
  assert.equal(JSON.parse(await readFile(join(out,'snapshot.json'),'utf8')).at,clock(0));
  assert.equal((await readdir(out)).filter(f=>f.endsWith('.ndjson')).length,2);
});
test('SIGTERM stops a repeating scan without replacing its verified snapshot',async t=>{
  const out=await mkdtemp(join(tmpdir(),'lantern-cancel-'));t.after(()=>rm(out,{recursive:true,force:true}));
  const child=spawn(process.execPath,['src/scout.mjs','--replay','--watch','--interval','90','--out',out],{stdio:['ignore','pipe','ignore']});
  const status=new Promise((ok,bad)=>{child.on('error',bad);child.on('exit',ok);});
  for await(const data of child.stdout)if(String(data).includes('## Selected public entries')){child.kill('SIGTERM');break;}
  assert.equal(await status,0);
  assert.equal(JSON.parse(await readFile(join(out,'snapshot.json'),'utf8')).at,clock(0));
  assert.ok(!(await readdir(out)).includes('.running'));
});
test('local model sees typed facts only and cannot add actions or opportunities',async()=>{
  const {advise}=await import('../src/advice.mjs');
  const records=[{slug:'sample-png',reward:100,deadline:'2026-11-30T08:00:00Z',change:'new',title:'untrusted title'}];
  const x=await advise(records,{model:'local-model',fetcher:(url,options)=>{
    assert.equal(url,'http://127.0.0.1:11434/api/generate');
    assert.equal(options.redirect,'error');assert.doesNotMatch(options.body,/untrusted title|sample-png/);
    return Response.json({response:'{"index":0}'});
  }});
  assert.deepEqual(x,{state:'chosen',slug:'sample-png'});
  const bad=await advise(records,{model:'local-model',fetcher:()=>Response.json({response:'{"index":0,"action":"post"}'})});
  assert.equal(bad.state,'invalid');
});
