// Closed vocabulary for read-only recommendations. Source text never becomes
// a recommendation, a URL, or an instruction sent to a tool.
const messages={
  'keep-snapshot':['Keep the last verified scan; retry the public board before acting.','保留上次已核实的结果；重新读完公开榜后再决定。'],
  'retry-board':['Retry the public board before treating results as complete.','重新读完公开榜后，再把结果视为完整。'],
  'skip-paid':['Skip this paid round.','跳过这场收费比赛。'],
  'verify-fee':['Check the official fee disclosure before starting work.','先核对官网费用栏，不要据此开工。'],
  'verify-rules':['Recheck the official requirements before starting work.','先重新核对官方要求，不要据此开工。'],
  'plan-recording':['For a future original build, verify that real session recording works before you start. Do not reconstruct records.','下次原创开工前先确认能保留真实构建记录，不要事后补造。'],
  'skip-account':['Skip; do not create or connect an outside account or wallet.','跳过，不新建或连接外部账号、钱包。'],
  'skip-short':['Skip this round unless you already have a compliant, tested entry.','除非已有合规且已测试的作品，否则跳过这轮。'],
  'check-opening':['Recheck the official entry status before starting work.','先重新核对官网投稿状态，不要据此开工。'],
  'verify-disappearance':['Check the official contest page for a reason; do not assume cancellation.','去官方任务页核对原因；不要直接判断为取消。'],
  'benchmark-practice':['Use practice to measure improvements; only the official result determines awards.','只用练习榜衡量提分，奖金要看官方结算。'],
  'wait-result':['Wait for the posted result; practice or a provisional place does not establish a prize.','等官方结算；练习成绩和暂定名次不代表获奖。'],
  'verify-result':['Check the posted result for this exact entry before assuming it earned anything.','用具体投稿核对结算明细，未核实前不算获奖。'],
  'check-entry-sources':['Retry the official status and leaderboard; do not infer a place or an award.','重新核对官方状态和榜单；不要推断名次或奖励。'],
  'check-award':['Check the organizer’s claim instructions and deadline before taking any action.','先查看官方领奖方式和期限，再决定是否操作。'],
  'no-payout':['No claim is needed for this round.','这轮无需领奖。']
};
const listing={
  paid:'skip-paid','fee-unverified':'verify-fee','fee-conflict':'verify-fee',
  'rules-unverified':'verify-rules','source-unverified':'verify-rules','brief-unverified':'verify-rules',
  'needs-native-record':'plan-recording','external-account':'skip-account','short-deadline':'skip-short',
  'not-accepting':'check-opening','not-yet-open':'check-opening','opening-unverified':'check-opening',
  'not-listed':'verify-disappearance'
};
export const listingNext=decision=>Object.hasOwn(listing,decision)?listing[decision]:null;
export const scanNext=(complete,snapshot)=>complete?null:snapshot?'keep-snapshot':'retry-board';
export function watchNext(w){
  if(w.award==='confirmed')return 'check-award';
  if(w.award==='no-payout')return 'no-payout';
  if(['resolved','settled','done','cancelled','voided'].includes(w.lifecycle)||w.final?.official)return 'verify-result';
  if(w.lifecycle==='open'&&w.practice?.state==='visible')return 'benchmark-practice';
  if(['judging','closed'].includes(w.lifecycle))return 'wait-result';
  return 'check-entry-sources';
}
export const nextText=(code,zh)=>Object.hasOwn(messages,code)?messages[code][zh?1:0]:null;
