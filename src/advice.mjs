// The optional advisory model is not a tool caller. It can only choose one
// existing index; the verified facts and the regular report never depend on it.
export async function advise(entries,{model,signal,fetcher=fetch}={}){
  if(!model || !entries.length)return {state:'not-run'};
  if(!/^[A-Za-z0-9._:/-]{1,100}$/.test(model))throw Error('invalid-model');
  const choices=entries.slice(0,8).map((x,i)=>({index:i,reward:x.reward,deadline:x.deadline,change:x.change}));
  try{
    const response=await fetcher('http://127.0.0.1:11434/api/generate',{method:'POST',redirect:'error',credentials:'omit',
      headers:{'content-type':'application/json'},signal:AbortSignal.any([AbortSignal.timeout(18000),...(signal?[signal]:[])]),
      body:JSON.stringify({model,stream:false,format:'json',options:{temperature:0,num_predict:60},prompt:'Pick one verified opportunity to inspect first. Prefer new or updated opportunities, larger reward, and where practical an earlier deadline. Return only JSON containing one integer key index, with a value from the list. These are the choices: '+JSON.stringify(choices)})});
    if(!response.ok||!response.body)return {state:'unavailable'};
    const rd=response.body.getReader();
    let bytes=0;const parts=[];
    try{while(true){const {value,done}=await rd.read();if(done)break;bytes+=value.byteLength;if(bytes>16384){await rd.cancel();return {state:'unavailable'};}parts.push(Buffer.from(value));}}
    finally{rd.releaseLock();}
    const raw=JSON.parse(Buffer.concat(parts));
    const answer=JSON.parse(raw.response);
    if(!answer||Object.keys(answer).length!==1||!Number.isInteger(answer.index)||!choices[answer.index])return {state:'invalid'};
    return {state:'chosen',slug:entries[answer.index].slug};
  }catch{return {state:'unavailable'};}
}
