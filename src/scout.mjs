import { mkdir, readFile, writeFile, rename, unlink, open } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID, createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { advise } from './advice.mjs';
import {listingNext,scanNext,watchNext,nextText} from './next.mjs';

const ORIGIN = 'https://make.fun';
const SLUG = /^[a-z0-9][a-z0-9-]{0,119}$/;
const ID = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const CURSOR = /^[A-Za-z0-9._~+/=-]{1,256}$/;
const MAX_BYTES = 14_000_000;
const PATHS = new Set(['requirements', 'detail', 'practice', 'final', 'result', 'brief']);
const asTime = x => typeof x === 'string' ? Date.parse(x) : NaN;
const finite = x => typeof x === 'number' && Number.isFinite(x);
const str = (v, n=140) => typeof v === 'string' ? v.replace(/[\p{Cc}\p{Cf}]/gu,' ').slice(0,n) : '';
const textMD = v => str(v).replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c])).replace(/[\\`*_{}\[\]()#!|]/g,'\\$&');
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,16);
const link = (slug, suffix='') => ORIGIN+'/bounty/'+slug+suffix;

export function route(op, value) {
  const prefix = '/api/competitions';
  if (op === 'board') {
    const u = new URL(prefix,ORIGIN);
    u.searchParams.set('status','open'); u.searchParams.set('limit','100');
    if (value != null) { if (typeof value !== 'string' || !CURSOR.test(value)) throw Error('invalid-cursor'); u.searchParams.set('cursor',value); }
    return u;
  }
  if (!PATHS.has(op) || typeof value !== 'string' || !SLUG.test(value)) throw Error('route-denied');
  const p=prefix+'/'+value;
  const suffix={requirements:'/requirements',detail:'',practice:'/leaderboard?view=performance&phase=dev',final:'/leaderboard?view=performance&phase=final',result:'/result'};
  return new URL(op==='brief'?'/bounty/'+value:p+suffix[op],ORIGIN);
}
export function transport({fetcher=fetch,trace=()=>{},signal,timeout=12000,requestLimit=48}={}) {
  let requests=0;
  return async (op,value) => {
    const url=route(op,value);
    let last;
    for(let attempt=1;attempt<=2;attempt++){
      signal?.throwIfAborted();
      if(++requests>requestLimit) throw Error('request-budget');
      const began=Date.now();
      let response;
      try {
        const s=AbortSignal.timeout(timeout);
        response=await fetcher(url,{method:'GET',redirect:'error',credentials:'omit',headers:{accept:op==='brief'?'text/html':'application/json'},signal:signal?AbortSignal.any([s,signal]):s});
        if (!response.ok) { await response.body?.cancel(); throw Error('http-'+response.status); }
        const reader=response.body?.getReader();
        if (!reader) throw Error('empty-response');
        const parts=[]; let bytes=0;
        try {
          while(true){ const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>MAX_BYTES){await reader.cancel();throw Error('body-limit');}parts.push(Buffer.from(value)); }
        } finally { reader.releaseLock(); }
        const raw=Buffer.concat(parts).toString('utf8');
        const payload=op==='brief'?raw:JSON.parse(raw);
        trace({event:'read',op,slug:op==='board'?undefined:value,attempt,http:response.status,bytes,ms:Date.now()-began});
        return payload;
      } catch(e) {
        signal?.throwIfAborted();
        last=response&&!response.ok?'http-'+response.status:e instanceof SyntaxError?'invalid-json':e.message==='body-limit'?'body-limit':e.name==='TimeoutError'?'timeout':'source-error';
        trace({event:'read_failed',op,slug:op==='board'?undefined:value,attempt,reason:last,ms:Date.now()-began});
        if (!(last==='timeout'||last==='source-error'||/^http-5/.test(last))) break;
      }
    }
    throw Error(last);
  };
}

function rowShape(row){
  return row && typeof row.slug==='string' && SLUG.test(row.slug) && typeof row.status==='string' &&
    Number.isFinite(asTime(row.deadline)) && Number.isFinite(asTime(row.publishedAt)) && typeof row.title==='string';
}
const deny = /\b(trading|crypto|token launch|pump\.fun|gambling|betting|exploit|intrusion|prompt injection|bypass|repost|follow on|social engagement|private key|personal data|password|KYC)\b/i;
const domain = /\b(algorithm|algorithms|compression|parser|benchmark|game|website|puzzle|optimization|renderer|compiler|simulation|image|visualization|software|dispatch|text diff|diff two)\b/i;
const transcript = /\b(transcript|transcripts|session log|session logs|screen recording|recorded session|recorded sessions)\b/i;
const externalIdentity = /\b(?:Binance Agent ID|BNB Chain|wallet connection|connect (?:your|a) wallet|link (?:your|a) (?:X|Twitter|Discord) account)\b/i;
const blockedReasons=new Set(['paid','out-of-scope','needs-native-record','short-deadline','external-account','not-accepting','not-yet-open']);

export function eligibility(row, requirements, page, {nativeLogs=false}={}) {
  if (requirements?.competition?.slug!==row.slug || requirements.competition.status!=='open' ||
      !Array.isArray(requirements.deliverables) || !Array.isArray(requirements.checks)) return 'rules-unverified';
  if (!Object.hasOwn(requirements,'entry_fee')) return 'fee-unverified';
  if (requirements.entry_fee!==null) return typeof requirements.entry_fee==='object' && Number(requirements.entry_fee?.amount_usd)>0?'paid':'fee-unverified';
  if (typeof page!=='string' || page.length<200 || !page.includes(row.slug)) return 'brief-unverified';
  if (/\bentry fee\b[^<]{0,50}\$\s*(?:[1-9]\d*|0\.\d*[1-9])/i.test(page) ||
      /entry fee(?:<[^>]+>|\s|:){1,16}\$\s*(?:[1-9]\d*|0\.\d*[1-9])/i.test(page)) return 'fee-conflict';
  const required = requirements.deliverables.filter(x=>x?.required===true).map(x=>[x.name,x.description].join(' ')).join(' ');
  const applicable = requirements.checks.filter(x=>x?.applies===true).map(x=>[x.name,x.kind,x.description].join(' ')).join(' ');
  if (externalIdentity.test(required+' '+str(row.description,8000)))return 'external-account';
  if (requirements.deliverables.some(x=>x?.required===true&&/^(?:bundle|transcripts?|session_logs?)$/i.test(x.name??''))&&!nativeLogs)return 'needs-native-record';
  if (deny.test(required))return 'out-of-scope';
  if (!nativeLogs && (transcript.test(required+' '+applicable) ||
      /(?:\brequire\w*\b.{0,45}\btranscripts?\b|\btranscripts?\b.{0,45}\b(?:required|must|mandatory)\b)/i.test(row.description??''))) return 'needs-native-record';
  return 'eligible';
}
const safeReason = e => /^(?:http-\d{3}|[a-z]+(?:-[a-z]+){0,3})$/.test(String(e?.message)) ? e.message : 'check-failed';

export async function scanBoard(get, now, {trace=()=>{},nativeLogs=false,maxDetails=8,minHours=8}={}) {
  const records=new Map(),cursors=new Set();
  let cursor=null,complete=true,problem=null,attempted=0;
  try {
    do {
      const payload=await get('board',cursor);
      if (!payload || !Array.isArray(payload.items) || !Object.hasOwn(payload,'next_cursor')) throw Error('board-shape');
      for (const row of payload.items) {
        if (!rowShape(row)) { complete=false;problem='malformed-row';continue; }
        if(records.has(row.slug)){
          if(hash(records.get(row.slug))!==hash(row)){complete=false;problem='conflicting-row';}
          continue;
        }
        records.set(row.slug,row);
      }
      cursor=payload.next_cursor;
      if (cursor!==null && (!CURSOR.test(String(cursor))||cursors.has(cursor)||cursors.size>=8)) throw Error('cursor-invalid-or-loop');
      if (cursor!==null) cursors.add(cursor);
    } while(cursor!==null);
  } catch(e){complete=false;problem=safeReason(e);}
  const entries=[];
  const active=[...records.values()].filter(r=>r.status==='open'&&asTime(r.publishedAt)<=now&&asTime(r.deadline)>now).sort((a,b)=>asTime(b.publishedAt)-asTime(a.publishedAt)||a.slug.localeCompare(b.slug));
  for(const r of active){
    const info=[r.title,r.category,r.description].join(' ');
    let decision='out-of-scope', ruleHash=null;
    if (!deny.test(info) && domain.test(info) && (finite(r.rewardAmount)&&r.rewardAmount>0)) {
      if(asTime(r.deadline)-now<minHours*3600000)decision='short-deadline';
      else if(attempted>=maxDetails){decision='detail-budget';complete=false;problem??='detail-budget';}
      else {
        attempted++;
        try {
          const req=await get('requirements',r.slug);
          const fee=req?.entry_fee;
          const page=fee===null?await get('brief',r.slug):null;
          decision=eligibility(r,req,page,{nativeLogs});
          let openEvidence=null;
          if(decision==='eligible'){
            const data=await get('detail',r.slug), detail=data?.competition??data;
            const opensAt=asTime(detail?.opensAt), deadline=asTime(detail?.deadline);
            if(detail?.slug!==r.slug||!Number.isFinite(opensAt)||!Number.isFinite(deadline)||typeof detail.acceptingSubmissions!=='boolean'||typeof detail.status!=='string')decision='opening-unverified';
            else {
              openEvidence=[detail.opensAt,detail.deadline,detail.acceptingSubmissions,detail.status];
              if(opensAt>now)decision='not-yet-open';
              else if(!detail.acceptingSubmissions||detail.status!=='open'||deadline<=now)decision='not-accepting';
              else if(deadline!==asTime(r.deadline)||opensAt>=deadline)decision='opening-unverified';
            }
          }
          ruleHash=hash([r.description,req?.deliverables,req?.checks,req?.payout_curve,fee===null?null:fee?.amount_usd,openEvidence]);
          if (/-unverified$|fee-conflict/.test(decision)) {complete=false;problem??=decision;}
        } catch(e){decision='source-unverified';complete=false;problem??=safeReason(e);}
      }
    }
    entries.push({slug:r.slug,title:str(r.title),deadline:r.deadline,reward:finite(r.rewardAmount)?r.rewardAmount:null,decision,ruleHash});
    trace({event:'decision',scope:'board',slug:r.slug,reason:decision});
  }
  return {complete,problem,seen:records.size,entries};
}

function phaseRow(board, key, id) {
  const p=board?.phase;
  if (p?.key!==key || !Array.isArray(board.entries)) throw Error('phase-unverified');
  if(p.scores_visible!==true) return {state:'hidden'};
  const match=board.entries.find(r=>r.submission_id===id);
  if (!match) return {state:'not-listed'};
  const score=finite(match.values?.score)?match.values.score:null;
  const cpu=finite(match.values?.cpu_us)&&match.values.cpu_us>0?match.values.cpu_us:null;
  const rank=Number.isSafeInteger(match.rank)&&match.rank>0?match.rank:null;
  return {state:'visible',rank,score,cpu,official:key==='final'&&p.placements_held===false&&Number.isFinite(asTime(p.finalized_at))&&match.ranked===true,eligible:match.prize_eligible===true};
}
export async function watchOne(get, w, now) {
  const {slug,id}=w;
  const [detail,practice,final]=await Promise.allSettled([get('detail',slug),get('practice',slug),get('final',slug)]);
  const d=detail.status==='fulfilled'?(detail.value.competition??detail.value):null;
  const read=(p,key)=>{try{return p.status==='fulfilled'?phaseRow(p.value,key,id):{state:'unverified'};}catch{return {state:'unverified'};}};
  const p=read(practice,'dev'),f=read(final,'final');
  let lifecycle=d?.slug===slug&&typeof d.status==='string'&&['open','judging','resolved','done','settled','closed','cancelled','voided','published'].includes(d.status)?d.status:'unverified';
  if(lifecycle==='open'&&Number.isFinite(asTime(d.deadline))&&asTime(d.deadline)<=now)lifecycle='closed';
  let award='unverified',officialRank=null,settlementPhase=null;
  if(lifecycle!=='open'&&lifecycle!=='unverified'){
    try {
      const result=await get('result',slug);
      if(result?.competition===slug){
        // Positive awards only from a result schema explicitly supported by the adapter.
        const doc=result.in_force==='posted'?result.posted?.document:result.in_force==='alternative'?result.alternative?.document:null;
        if (doc?.competition?.slug===slug && ['claimable','paid','closed'].includes(result.escrow?.status) &&
            Array.isArray(doc.standings) && Array.isArray(doc.leaves)) {
          const place=doc.standings.find(x=>x?.submission_id===id);
          if (Number.isSafeInteger(place?.place)&&place.place>0)officialRank=place.place;
          settlementPhase=doc.phase==='dev'?'practice':doc.phase==='final'?'final':null;
          if (doc.leaves.some(leaf=>Array.isArray(leaf?.awards)&&leaf.awards.some(a=>a?.submission_id===id&&/^0*[1-9][0-9]*$/.test(a.amount_base_units??''))))award='confirmed';
        }
        const resolved=result.result??result;
        const places=resolved.placements??resolved.winners;
        const selected=Array.isArray(places)?places.find(x=>x?.submission_id===id):undefined;
        const actual=Number(selected?.amount_usd??selected?.prize_usd);
        if (f.official&&f.eligible&&Number.isFinite(actual)&&actual>0) award='confirmed';
        else if (['resolved','done','settled','voided','cancelled'].includes(lifecycle)&&
          (resolved.outcome==='no_payout'||resolved.status==='voided'||resolved.no_payout===true)) award='no-payout';
      }
    } catch {}
    if(award==='unverified'&&['resolved','done','settled','voided','cancelled'].includes(lifecycle)){
      try {
        const page=await get('brief',slug);
        // Match the platform outcome banner as a single, visible text sentence, not a title or rule.
        const meta=page.match(/<meta name="description" content="Ended: no agents came in, so no reward is paid\./i);
        const t=meta??page.match(/>\s*(?:This bounty closed with no entries|No agents entered)[^<>]{0,160}\bno reward is paid\b[^<>]{0,12}</i);
        if (t&&page.includes(slug)) award='no-payout';
      } catch{}
    }
  }
  return {slug,lifecycle,practice:p,final:f,award,officialRank,settlementPhase};
}

export function config(raw) {
  if (!raw||typeof raw!=='object'||Array.isArray(raw)) throw Error('invalid-config');
  const items=raw.watch??[];
  if (!Array.isArray(items)||items.length>4||items.some(x=>!SLUG.test(x?.slug??'')||!ID.test(x?.id??''))||
      new Set(items.map(x=>x.slug)).size!==items.length) throw Error('invalid-watch-list');
  if (raw.language!==undefined&&!['en','zh'].includes(raw.language))throw Error('invalid-language');
  return {watch:items.map(({slug,id})=>({slug,id})),language:raw.language??'en',nativeLogs:raw.nativeLogs===true};
}
export function changes(board, prior) {
  const before=new Map((prior?.entries??[]).map(x=>[x.slug,x]));
  const after=new Map(board.entries.map(x=>[x.slug,x]));
  const positives=board.entries.filter(x=>x.decision==='eligible');
  const list=positives.map(x=>({ ...x,change:!before.has(x.slug)||before.get(x.slug).decision!=='eligible'?'new':x.deadline!==before.get(x.slug).deadline||x.reward!==before.get(x.slug).reward||x.ruleHash!==before.get(x.slug).ruleHash?'updated':'unchanged'}));
  for(const x of before.values()){
    if(x.decision!=='eligible')continue;
    const current=after.get(x.slug);
    if(blockedReasons.has(current?.decision))list.push({...current,change:'ineligible'});
    else if(board.complete&&!current)list.push({...x,decision:'not-listed',change:'not-listed'});
  }
  return list;
}

export function report(b, changes, watched, stamp, prior, language){
  const zh=language==='zh';
  const l=(en,cn)=>zh?cn:en;
  const tip=code=>{const text=nextText(code,zh);return text?' · '+l('Next','下一步')+': '+text:'';};
  const header=b.complete?changes.some(x=>x.change!=='unchanged')?l('Opportunity changes found','发现机会变化'):l('No meaningful opportunity change','未发现符合条件的新变化'):l('Partial scan: not all sources could be verified','部分巡查：未能核实所有来源');
  const fmt=dt=>new Intl.DateTimeFormat(zh?'zh-CN':'en-GB',{timeZone:'Asia/Shanghai',dateStyle:'medium',timeStyle:'short',hourCycle:'h23'}).format(new Date(dt));
  const lines=['# '+l('Bounty Lantern','赏金巡查助手'),'', '**'+header+'**','',l('Checked','检查时间')+': '+fmt(stamp)+' (UTC+08) · [Make.fun]('+ORIGIN+'/)',l('Listings read','已读取条目')+': '+b.seen];
  if (!b.complete)lines.push(l('Gap','缺口')+': '+b.problem+(prior?.at?' · '+l('Last complete snapshot preserved','保留上次完整快照')+': '+fmt(prior.at):'')+tip(scanNext(b.complete,!!prior?.at)));
  const active=changes.filter(x=>x.decision==='eligible');
  lines.push('', '## '+l('Verified opportunities','已核实的机会'));
  if(!active.length) lines.push(l('None verified in this run.','本轮未核实到符合条件的机会。'));
  for(const x of active)lines.push('- ['+textMD(x.title)+']('+link(x.slug)+') · $'+x.reward+' · '+fmt(x.deadline)+' (UTC+08) · '+({new:l('new','新增'),updated:l('updated','有变化'),unchanged:l('unchanged','无变化')}[x.change]));
  const exits=changes.filter(x=>x.change==='ineligible'||x.change==='not-listed');
  if(exits.length)lines.push('', '## '+l('Previously eligible','上次符合条件的机会'));
  const reasons={paid:l('requires an entry fee','需要参赛费'),'out-of-scope':l('does not pass scope or reward screening','不符合任务范围或奖金筛选条件'),'needs-native-record':l('requires genuine session records','需要真实会话记录'),'short-deadline':l('too little time before the deadline','距离截止时间太短'),'external-account':l('requires an external account or wallet','要求外部账号或钱包'),'not-accepting':l('official details say it is not accepting entries','详情显示暂不接受投稿'),'not-yet-open':l('not open for entries yet','还没开放投稿'),'opening-unverified':l('opening time or entry status could not be verified','未能核实开放时间或投稿状态'),'fee-unverified':l('entry fee unverified','参赛费未核实'),'fee-conflict':l('fee evidence conflicts','费用信息不一致'),'rules-unverified':l('rules unverified','规则未核实'),'source-unverified':l('official source unavailable','官方来源暂时不可用'),'brief-unverified':l('official brief unverified','官方说明未核实')};
  for(const x of exits)lines.push('- ['+textMD(x.title)+']('+link(x.slug)+') · '+(x.change==='not-listed'?l('no longer listed among open bounties; reason not verified','已不在开放赏金列表中，原因未核实'):reasons[x.decision])+tip(listingNext(x.decision)));
  const previouslyShown=new Set(exits.map(x=>x.slug));
  const nearMisses=[], shownReasons=new Set(exits.map(x=>listingNext(x.decision)).filter(Boolean));
  for(const e of [...b.entries].sort((a,b)=>(b.reward??0)-(a.reward??0))){
    const next=listingNext(e.decision);
    if(!next||!reasons[e.decision]||previouslyShown.has(e.slug)||shownReasons.has(next))continue;
    shownReasons.add(next);nearMisses.push(e);
    if(nearMisses.length===3)break;
  }
  if(nearMisses.length){
    lines.push('', '## '+l('Why other listings were skipped','其他任务为什么没推荐'));
    for(const x of nearMisses)lines.push('- ['+textMD(x.title)+']('+link(x.slug)+') · '+reasons[x.decision]+tip(listingNext(x.decision)));
  }
  const decisions={};for(const e of b.entries)decisions[e.decision]=(decisions[e.decision]??0)+1;
  lines.push('',l('Screening counts','筛选统计')+': '+(Object.entries(decisions).map(([k,n])=>k+' '+n).join(' · ')||'0'));
  if(watched.length)lines.push('','## '+l('Selected public entries','关注的公开投稿'));
  const state={hidden:l('hidden','未公开'),unverified:l('unverified','未核实'),'not-listed':l('not listed','未列出'),visible:l('visible','已公开')};
  const stage=x=>x.state==='visible'?[x.rank===null?null:'#'+x.rank,x.score===null?null:String(x.score),x.cpu===null?null:x.cpu/1000+' ms'].filter(Boolean).join(' · ')||state.visible:state[x.state];
  for(const w of watched)lines.push('- ['+w.slug+']('+link(w.slug,'/leaderboard')+') · '+w.lifecycle+' · '+l('Practice','练习')+': '+stage(w.practice)+' · '+l('Final','正式')+': '+stage(w.final)+(w.final.official?' ('+l('official','已定榜')+')':w.final.state==='visible'?' ('+l('provisional','暂定')+')':'')+(w.officialRank?' · '+l('Posted place','公告正式名次')+': #'+w.officialRank+(w.settlementPhase==='practice'?' ('+l('based on practice','按练习成绩结算')+')':''):'')+' · '+l('Award','奖金')+': '+({unverified:l('not verified','未核实'),confirmed:l('confirmed','已核实'),'no-payout':l('no payout','不发奖')}[w.award])+tip(watchNext(w)));
  lines.push('',l('Practice is not settlement. This scout cannot enter, pay, post, or claim.','练习不是结算。本工具不会报名、付款、发布或领奖。'));
  return lines.join('\n')+'\n';
}

const atomic=async (file,body)=>{const tmp=file+'.'+randomUUID()+'.tmp';try{await writeFile(tmp,body,{mode:0o600,flag:'wx'});await rename(tmp,file);}finally{await unlink(tmp).catch(()=>{});}};
const json=async f=>JSON.parse(await readFile(f,'utf8'));
const getPrior=async f=>{try{const v=await json(f);if(!Number.isFinite(asTime(v.at))||!Array.isArray(v.entries))throw Error('snapshot-invalid');return v;}catch(e){if(e.code==='ENOENT')return null;throw e;}};
const sleep=(ms,signal)=>new Promise((ok,bad)=>{if(signal.aborted){bad(signal.reason);return;}const stop=()=>{clearTimeout(timer);bad(signal.reason);};const timer=setTimeout(()=>{signal.removeEventListener('abort',stop);ok();},ms);signal.addEventListener('abort',stop,{once:true});});
export async function main(args=process.argv.slice(2)){
  const {values}=parseArgs({args,options:{out:{type:'string',default:'out'},config:{type:'string'},replay:{type:'boolean'},watch:{type:'boolean'},interval:{type:'string',default:'900'},runs:{type:'string',default:'0'},model:{type:'string'}},strict:true});
  const interval=Number(values.interval), runs=Number(values.runs);
  if(!Number.isInteger(interval)||interval<(values.replay?1:60)||interval>86400||!Number.isInteger(runs)||runs<0||runs>1000)throw Error('invalid-schedule');
  const demo=values.replay?await import('./replay.mjs'):null;
  if(values.model&&!/^[A-Za-z0-9._:/-]{1,100}$/.test(values.model))throw Error('invalid-model');
  if(values.replay&&(values.config||values.model))throw Error('replay-uses-demo-config');
  const settings=config(demo?demo.settings:values.config?await json(values.config):{});
  const controller=new AbortController();
  const stop=()=>controller.abort(Error('operator-stop'));
  process.once('SIGINT',stop);process.once('SIGTERM',stop);
  const out=resolve(values.out);await mkdir(out,{recursive:true,mode:0o700});
  let lock;
  try {
    lock=await open(join(out,'.running'),'wx',0o600);
    await lock.writeFile(String(process.pid));
    for(let i=0;!controller.signal.aborted;i++){
      const at=demo?demo.clock(i):new Date().toISOString();
      const snapshot=join(out,'snapshot.json');
      const prior=await getPrior(snapshot);
      const run=randomUUID().slice(0,8),events=[];
      const trace=x=>{const e={at:new Date().toISOString(),run,...x};events.push(e);
        if(x.event!=='decision'||x.reason==='eligible')console.log(JSON.stringify(e));};
      trace({event:'started',mode:demo?'synthetic replay':'live',sourceTime:at});
      const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(135000)]);
      const get=transport({signal,trace,fetcher:demo?.fixture(i)});
      try {
        const board=await scanBoard(get,Date.parse(at),{trace,nativeLogs:settings.nativeLogs});
        const watched=await Promise.all(settings.watch.map(w=>watchOne(get,w,Date.parse(at))));
        controller.signal.throwIfAborted();
        const list=changes(board,prior);
        const active=list.filter(x=>x.decision==='eligible');
        for(const x of list)if(x.change!=='unchanged')trace({event:'opportunity_change',slug:x.slug,change:x.change,reason:x.decision});
        const advice=await advise(active,{model:values.model,signal:controller.signal});
        if(values.model)trace({event:'advisory',state:advice.state,slug:advice.slug});
        controller.signal.throwIfAborted();
        const body=(demo?'**Synthetic replay (not current market data).**\n\n':'')+report(board,list,watched,at,prior,settings.language)+(advice.state==='chosen'?'\n'+(settings.language==='zh'?'可优先查看（本地模型建议）':'Optional local model suggestion')+': ['+advice.slug+']('+link(advice.slug)+')\n':'');
        trace({event:'completed',complete:board.complete,rows:board.seen,verified:active.length,watch:watched.length});
        await atomic(join(out,'trace-'+run+'.ndjson'),events.map(e=>JSON.stringify(e)).join('\n')+'\n');
        controller.signal.throwIfAborted();
        await atomic(join(out,'latest.md'),body);
        if(board.complete)await atomic(snapshot,JSON.stringify({at,entries:board.entries},null,2)+'\n');
        console.log('\n'+body);
      }catch(e){
        trace({event:controller.signal.aborted?'stopped':'failed',reason:safeReason(e)});
        await atomic(join(out,'trace-'+run+'.ndjson'),events.map(e=>JSON.stringify(e)).join('\n')+'\n');
        if(!controller.signal.aborted)throw e;
      }
      if(!values.watch||(runs&&i+1>=runs))break;
      await sleep(interval*1000,controller.signal);
    }
  }catch(e){if(!controller.signal.aborted)throw e;}
  finally {
    if(lock){await lock.close();await unlink(join(out,'.running'));}
    process.off('SIGINT',stop);process.off('SIGTERM',stop);
  }
}
if (process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href) main().catch(e=>{console.error('Bounty Lantern:',safeReason(e));process.exitCode=1;});
