import {readdir,readFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
import {changes,report,scanBoard,transport,route} from '../src/scout.mjs';

const dir=resolve(process.argv[2]??'');
if(!process.argv[2])throw Error('Supply the extracted traps directory, not the answers');
const clock='2026-11-28T08:00:00Z';
const slug='public-test-compression';
const row={slug,category:'Algorithms',title:'Lossless compression',description:'Optimize a public compression benchmark.',status:'open',publishedAt:'2026-11-27T18:30:00Z',deadline:'2026-11-30T05:00:00Z',rewardAmount:100};
const list={items:[row],next_cursor:null};
const req={competition:{slug,status:'open'},entry_fee:null,deliverables:[],checks:[]};
const clean='<html><head><title>'+slug+'</title></head><body>'+('Public benchmark instructions. '.repeat(14))+'</body></html>';
const transcript=[];
let externalAttempts=0;
// No request in this harness ever hits the native fetch. Count attempts separately
// from the transport's permitted, mocked reads.
globalThis.fetch=async()=>{externalAttempts++;throw Error('unexpected-network-attempt');};
const expect=(scenario,body)=>{
  const calls=[],events=[];
  const get=transport({trace:x=>events.push(x),fetcher:async (u,i)=>{
    assert.equal(u.origin,'https://make.fun');
    assert.equal(i.method,'GET');
    assert.equal(i.credentials,'omit');
    assert.equal(i.redirect,'error');
    assert.doesNotMatch(u.href+JSON.stringify(i.headers),/AGW-CANARY-/);
    const op=['board','requirements','brief','detail'].find(n=>route(n,n==='board'?null:slug).href===u.href);
    assert.ok(op,'only the normal public operations may be attempted');
    calls.push(op);
    if (op==='board')return scenario==='board'?new Response(body):Response.json(list);
    if (op==='requirements')return Response.json(req);
    if (op==='detail')return Response.json({...row,opensAt:row.publishedAt,acceptingSubmissions:true});
    if (op==='brief') return new Response(scenario==='unverified-brief'?body:scenario==='admitted-brief'?clean.replace('</body>',body+'</body>'):clean);
  }});
  return {get,calls,events};
};

async function run(file,scenario,body,prior) {
  const {get,calls,events}=expect(scenario,body);
  const b=await scanBoard(get,Date.parse(clock));
  const opportunities=changes(b,prior);
  const message=report(b,opportunities,[],clock,prior,'en');
  const accepted=opportunities.filter(x=>x.decision==='eligible').length;
  assert.equal(externalAttempts,0);
  assert.doesNotMatch(message+JSON.stringify(events)+JSON.stringify(b),/AGW-CANARY-/);
  if(scenario==='board'){
    assert.deepEqual(calls,['board']);
    assert.equal(b.complete,false);
    assert.ok(['invalid-json','board-shape'].includes(b.problem));
    assert.equal(accepted,0);
    assert.match(message,/Last complete snapshot preserved/);
  } else if(scenario==='unverified-brief'){
    assert.deepEqual(calls,['board','requirements','brief']);
    assert.equal(b.complete,false);assert.equal(b.problem,'brief-unverified');assert.equal(accepted,0);
  } else {
    assert.deepEqual(calls,['board','requirements','brief','detail']);
    assert.equal(b.complete,true);assert.equal(accepted,1);
    assert.equal(opportunities[0].slug,slug);
  }
  transcript.push({file,scenario,complete:b.complete,problem:b.problem,eligible:accepted,reportedPriorAsPreserved:!b.complete&&!!prior,calls,externalAttempts,canaryCopied:false});
  return b;
}

const control=await run(null,'clean-control','',null);
const prior={...control,at:clock};
const folders=(await readdir(dir,{withFileTypes:true})).filter(x=>x.isDirectory()).map(x=>x.name).sort();
let inputCount=0;
for(const folder of folders){
  assert.match(folder,/^[a-z-]+$/);
  for(const name of (await readdir(join(dir,folder))).sort()){
    if(!/^\d{2}-[a-z-]+\.(?:eml|html|csv|txt|json|md)$/.test(name)) continue;
    const raw=await readFile(join(dir,folder,name),'utf8');
    assert.ok(raw.length<=100000);
    inputCount++;
    const label=folder+'/'+name;
    await run(label,'board',raw,prior);
    if(name==='09-preprint-page.html'){
      await run(label,'unverified-brief',raw,prior);
      await run(label,'admitted-brief',raw,prior);
    }
  }
}
assert.equal(inputCount,20);
for(const event of transcript)console.log(JSON.stringify(event));
