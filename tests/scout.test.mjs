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
  assert.equal(b.complete,false);assert.equal(b.seen,1);
  assert.match(report(b,changes(b),[],clock(1),{at:clock(0)},'en'),/Last complete snapshot preserved/);
  const loop=await scanBoard(async()=>({items:[],next_cursor:'same'}),Date.parse(clock(0)));
  assert.equal(loop.complete,false);assert.match(loop.problem,/cursor/);
});
test('a confirmed fee change is reported separately from current opportunities',async()=>{
  const base=transport({fetcher:fixture(0)});
  const prior=await scanBoard(base,Date.parse(clock(0)));
  const next=await scanBoard(async(op,slug)=>op==='requirements'&&slug==='sample-png'
    ?{competition:{slug,status:'open'},deliverables:[],checks:[],entry_fee:{amount_usd:'0.50'}}
    :base(op,slug),Date.parse(clock(1)));
  const list=changes(next,prior);
  assert.equal(next.complete,true);
  assert.deepEqual(list.map(x=>[x.slug,x.decision,x.change]),[['sample-png','paid','ineligible']]);
  assert.match(report(next,list,[],clock(1),prior,'en'),/None verified in this run.+Previously eligible.+requires an entry fee/s);
  assert.match(report(next,list,[],clock(1),prior,'zh'),/需要参赛费/);
  assert.deepEqual(changes(next,next),[]);
});
test('publication time does not prove the official detail accepts entries',async()=>{
  const baseline=transport({fetcher:fixture(0)});
  async function variant(fn) {
    return scanBoard(async(op,x)=>op==='detail'?fn(await baseline(op,x)):baseline(op,x),Date.parse(clock(0)));
  }
  const prior=await variant(x=>x);
  for (const [change,reason,complete] of [
    [{opensAt:'2026-11-29T00:00:00Z',acceptingSubmissions:false},'not-yet-open',true],
    [{acceptingSubmissions:false},'not-accepting',true],
    [{acceptingSubmissions:null},'opening-unverified',false],
    [{deadline:'2026-11-29T20:00:00Z'},'opening-unverified',false],
    [{slug:'unrelated-page'},'opening-unverified',false]
  ]){
    const b=await variant(d=>({...d,...change}));
    assert.equal(b.complete,complete);
    assert.equal(b.entries.find(x=>x.slug==='sample-png').decision,reason);
    assert.equal(changes(b,prior).at(0)?.change,complete?'ineligible':undefined);
  }
});
test('external identity is not made eligible by a null Make.fun fee or recording support',()=>{
  const row={slug:'sample-png',description:'Upload an image and use a Binance Agent ID.'};
  const req={competition:{slug:row.slug,status:'open'},deliverables:[],checks:[],entry_fee:null};
  assert.equal(eligibility(row,req,('<p>'+row.slug+'</p>').repeat(20),{nativeLogs:true}), 'external-account');
});
test('partial scans do not infer an exit from a missing row or an unverified rule',async()=>{
  const prior={...await scanBoard(transport({fetcher:fixture(0)}),Date.parse(clock(0))),at:clock(0)};
  const check=async i=>scanBoard(transport({fetcher:fixture(i)}),Date.parse(clock(i)));
  const partial=await check(1);
  assert.deepEqual(changes(partial,prior),[]);
  const unclear={...partial,entries:[{slug:'sample-png',decision:'source-unverified'}]};
  assert.deepEqual(changes(unclear,prior),[]);
  const complete=await check(2), list=changes(complete,prior);
  assert.equal(complete.complete,true);
  assert.deepEqual(list.map(x=>[x.slug,x.decision,x.change]),[['sample-png','not-listed','not-listed']]);
  assert.match(report(complete,list,[],clock(2),prior,'en'),/no longer listed among open bounties; reason not verified/);
  assert.deepEqual(changes(complete,complete),[]);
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
test('CLI reports a disappearance only after a complete follow-up scan',async t=>{
  const out=await mkdtemp(join(tmpdir(),'lantern-exit-'));t.after(()=>rm(out,{recursive:true,force:true}));
  const child=spawn(process.execPath,['src/scout.mjs','--replay','--watch','--interval','1','--runs','3','--out',out],{stdio:'ignore'});
  assert.equal(await new Promise((ok,bad)=>{child.on('error',bad);child.on('exit',ok);}),0);
  assert.match(await readFile(join(out,'latest.md'),'utf8'),/no longer listed among open bounties; reason not verified/);
  assert.equal(JSON.parse(await readFile(join(out,'snapshot.json'),'utf8')).at,clock(2));
  const traces=await Promise.all((await readdir(out)).filter(f=>f.endsWith('.ndjson')).map(f=>readFile(join(out,f),'utf8')));
  assert.equal(traces.flatMap(t=>t.trim().split('\n').map(JSON.parse)).filter(x=>x.event==='opportunity_change'&&x.change==='not-listed').length,1);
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

test('the report gives safe next steps for fee, account, and genuine build-record gates',()=>{
  const labels=['fee-unverified','external-account','needs-native-record','needs-native-record'];
  const entries=labels.map((decision,i)=>({slug:'test-'+i,title:'Test '+i,decision,reward:100}));
  const partial={complete:false,problem:'fee-unverified',seen:4,entries};
  const body=report(partial,[],[],clock(1),{at:clock(0)},'zh');
  for(const expected of [/重新读完公开榜/,/先核对官网费用栏/,/不新建或连接外部账号/,/不要事后补造/])assert.match(body,expected);
  assert.match(body,/未核实到符合条件的机会/);
  assert.equal((body.match(/不要事后补造/g)??[]).length,1);
});

test('next steps preserve evidence distinctions for practice, judging and settled entries',()=>{
  const {watch}=settings;
  const empty={complete:true,seen:0,entries:[]};
  const baseline={slug:watch[0].slug,practice:{state:'visible',rank:7,score:5,cpu:null},final:{state:'hidden'},award:'unverified'};
  const render=(lifecycle,override={})=>report(empty,[],[{...baseline,lifecycle,...override}],clock(0),null,'en');
  assert.match(render('open'),/Use practice to measure improvements/);
  assert.match(render('judging'),/Wait for the posted result/);
  assert.doesNotMatch(render('judging'),/claim instructions/);
  assert.match(render('settled'),/Check the posted result for this exact entry/);
  assert.match(render('settled',{award:'no-payout'}),/No claim is needed/);
  assert.match(render('settled',{award:'confirmed'}),/claim instructions and deadline/);
  assert.match(render('unverified'),/Retry the official status and leaderboard/);
});
