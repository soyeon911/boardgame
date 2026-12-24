import { createClient } from 'npm:@supabase/supabase-js@2';
export const GAMES = {fruit:{max:6,name:'과일 벨'},tiles:{max:4,name:'타일 랩'},code:{max:4,name:'코드 브레이커'}};
const fail=(msg)=>{throw new Error(msg)};
const check=(ok,msg)=>{if(!ok)fail(msg)};
const clone=o=>structuredClone(o);
const shuffle=a=>{for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a};
const range=n=>Array.from({length:n},(_,i)=>i);
const nick=n=>{const s=String(n??'').trim();check(s.length>=1&&s.length<=16,'닉네임은 1~16자입니다.');return s};
export const TURN_LIMITS=[0,30,60,90,120];
function validateLimit(value){check(TURN_LIMITS.includes(value),'지원하지 않는 제한 시간입니다.');return value;}
function resetDeadline(s,now){if(s.game==='tiles')s.deadline=s.status==='playing'&&s.turnLimit?now+s.turnLimit*1000:null;}
export function createRoom(game,id,name,turnLimit=0){check(Object.hasOwn(GAMES,game),'지원하지 않는 게임입니다.');return {game,host:id,players:[{id,name:nick(name)}],status:'waiting',turn:0,winners:[],data:null,logs:[],turnLimit:game==='tiles'?validateLimit(turnLimit):0,deadline:null};}
function log(s,t){s.logs.unshift(t);s.logs=s.logs.slice(0,25)}
function finish(s,indices){s.status='finished';s.winners=indices.map(i=>s.players[i].id);log(s,'게임 종료: '+indices.map(i=>s.players[i].name).join(', '));}
const next=(s,predicate=()=>true)=>{for(let j=1;j<=s.players.length;j++){const i=(s.turn+j)%s.players.length;if(predicate(i)){s.turn=i;return true}}return false};
const top=a=>a[a.length-1];
function fruitSum(d){const totals=[0,0,0,0];for(const p of d.piles){const c=top(p);if(c)totals[c.f]+=c.n}return totals;}
function fruitEnd(s){const d=s.data;const active=d.decks.filter(a=>a.length).length;const open=d.piles.some(a=>a.length);if((active<=1&&!open)||(!active&&!fruitSum(d).includes(5))){const scores=d.decks.map((a,i)=>a.length+d.piles[i].length);const max=Math.max(...scores);finish(s,range(scores.length).filter(i=>scores[i]===max));return true}return false}
function fruitAction(s,i,a){const d=s.data, name=s.players[i].name;
 if(a.type==='flip'){check(s.turn===i,'내 차례가 아닙니다.');check(d.decks[i].length,'남은 카드가 없습니다.');d.piles[i].push(d.decks[i].shift());log(s,name+' 카드 공개');if(!fruitEnd(s))next(s,j=>d.decks[j].length>0);}
 else if(a.type==='bell'){check(d.decks[i].length+d.piles[i].length>0,'탈락한 플레이어입니다.');if(fruitSum(d).includes(5)){d.decks[i].push(...d.piles.flat());d.piles=d.piles.map(()=>[]);log(s,name+' 정답! 공개 카드 획득');s.turn=i;fruitEnd(s)}else{let paid=0;for(let j=0;j<d.decks.length;j++){if(j!==i&&(d.decks[j].length+d.piles[j].length)>0&&d.decks[i].length){d.decks[j].push(d.decks[i].shift());paid++}}log(s,name+' 오답 · 카드 '+paid+'장 벌칙');if(!fruitEnd(s)&&!d.decks[s.turn].length)next(s,j=>d.decks[j].length>0)}}else fail('알 수 없는 행동입니다.');}
const colors=['red','blue','black','orange'];
function tileDeck(){return shuffle([...colors.flatMap(c=>range(13).flatMap(n=>[0,1].map(k=>({id:`${c}-${n+1}-${k}`,c,n:n+1})))),{id:'j0',c:'joker',n:0},{id:'j1',c:'joker',n:0}]);}
export function tileValue(ids,by){const a=ids.map(id=>by[id]);if(a.some(t=>!t)||a.length<3||a.length>13||new Set(ids).size!==ids.length)return null;const normal=a.filter(t=>t.c!=='joker'),j=a.length-normal.length;if(!normal.length)return null;let best=null;
 if(a.length<=4&&normal.every(t=>t.n===normal[0].n)&&new Set(normal.map(t=>t.c)).size===normal.length)best=a.length*normal[0].n;
 if(normal.every(t=>t.c===normal[0].c)&&new Set(normal.map(t=>t.n)).size===normal.length){for(let start=1;start+a.length-1<=13;start++){if(a.every((t,k)=>t.c==='joker'||t.n===start+k))best=Math.max(best??0,a.length*(2*start+a.length-1)/2)}}return best;
}
function tileAction(s,i,a){const d=s.data;check(s.turn===i,'내 차례가 아닙니다.');const hand=d.hands[i],name=s.players[i].name;
 if(a.type==='draw'){const prefix=name+(a.timeout?' 시간 초과 · 자동':'');d.lastDrawn??={};d.lastDrawn['p:'+s.players[i].id]=null;if(d.pool.length){const drawn=d.pool.shift();hand.push(drawn);d.lastDrawn['p:'+s.players[i].id]=drawn.id;d.passes=0;log(s,prefix+' 타일 1개 뽑기')}else{d.passes++;log(s,prefix+' 패스');if(d.passes>=s.players.length){const scores=d.hands.map(h=>h.reduce((v,t)=>v+(t.c==='joker'?30:t.n),0));finish(s,range(scores.length).filter(i=>scores[i]===Math.min(...scores)));return}}next(s);return;}
 check(a.type==='meld','알 수 없는 행동입니다.');const groups=a.groups;check(Array.isArray(groups)&&groups.length<=36&&groups.every(g=>Array.isArray(g)&&g.every(t=>typeof t==='string')),'조합 데이터가 잘못되었습니다.');const old=d.groups.flat(),flat=groups.flat();const by=Object.fromEntries([...old,...hand].map(t=>[t.id,t]));check(new Set(flat).size===flat.length&&flat.every(id=>Object.hasOwn(by,id)),'중복 또는 소유하지 않은 타일입니다.');check(old.every(t=>flat.includes(t.id)),'기존 테이블 타일을 모두 사용해야 합니다.');const used=hand.filter(t=>flat.includes(t.id));check(used.length>0,'내 타일을 최소 하나 사용해야 합니다.');const values=groups.map(g=>tileValue(g,by));check(values.every(v=>v!==null),'유효하지 않은 조합이 있습니다. 연속 숫자는 같은 색상으로 오름차순 배치하세요.');
 if(!d.opened[i]){check(groups.length>=d.groups.length&&d.groups.every((g,k)=>JSON.stringify(g.map(t=>t.id))===JSON.stringify(groups[k])),'첫 등록은 기존 조합을 변경할 수 없습니다.');const sum=values.slice(d.groups.length).reduce((x,y)=>x+y,0);check(sum>=30,'첫 등록 합계는 30점 이상이어야 합니다.');d.opened[i]=true;}
 d.groups=groups.map(g=>g.map(id=>by[id]));d.hands[i]=hand.filter(t=>!flat.includes(t.id));d.lastDrawn??={};d.lastDrawn['p:'+s.players[i].id]=null;d.passes=0;log(s,name+' 타일 '+used.length+'개 등록');if(!d.hands[i].length)finish(s,[i]);else next(s);
}
const alive=(d,i)=>d.hands[i].some(t=>!t.open);
const compareCode=(a,b)=>a.n-b.n||(a.c===b.c?0:a.c==='black'?-1:1);
function insertCode(h,t,slot){if(t.n==='-'){check(Number.isInteger(slot)&&slot>=0&&slot<=h.length,'조커를 넣을 위치를 선택하세요.');h.splice(slot,0,t);}else{const k=h.findIndex(x=>x.n!=='-'&&compareCode(t,x)<0);h.splice(k<0?h.length:k,0,t);}}
function codeDraw(d,color){check(['black','white'].includes(color),'색상을 선택하세요.');const k=d.pool.findIndex(t=>t.c===color);check(k>=0,'해당 색상의 타일이 없습니다.');return d.pool.splice(k,1)[0];}
function codeSetupNext(s){const d=s.data;if(d.hands.some(h=>h.length<d.initialCount))return;s.turn=d.first;d.phase='draw';log(s,s.players[s.turn].name+' 선공 · 추리 시작');}
function codeInsertPending(s,open=false){const d=s.data;if(!d.pending)return;d.pending.open=open;insertCode(d.hands[s.turn],d.pending,d.pendingSlot);d.lastDrawn[s.turn]=d.pending.id;d.pending=null;d.pendingSlot=null;}
function codeEnd(s){const d=s.data;const live=range(d.hands.length).filter(i=>alive(d,i)||(i===s.turn&&d.pending&&!d.pending.open));if(live.length<=1){codeInsertPending(s);d.phase='finished';finish(s,live);return true}return false;}
function codeNext(s){const d=s.data;d.phase='draw';d.pending=null;d.pendingSlot=null;d.answerDeadline=null;next(s,j=>alive(d,j));}
function codeResolve(s){const d=s.data,q=d.dialogs.at(-1),t=d.hands[q.target][q.index];check(q&&q.result===null&&t&&!t.open,'이미 처리한 추리입니다.');q.result=t.n===q.number;d.answerDeadline=null;if(q.result){t.open=true;log(s,s.players[q.actor].name+' 정답 · '+s.players[q.target].name+'의 '+(q.index+1)+'번 타일');d.phase='continue';codeEnd(s);}else{log(s,s.players[q.actor].name+' 오답 · '+s.players[q.target].name+'의 '+(q.index+1)+'번 타일');if(d.pending){codeInsertPending(s,true);if(!codeEnd(s))codeNext(s);}else{d.phase='penalty';}}}
function codeAction(s,i,a,now){const d=s.data;check(d.initialCount,'이전 버전의 방입니다. 새 방을 만들어 주세요.');const name=s.players[i].name;
 if(a.type==='answer'){check(d.phase==='answer'&&d.dialogs.at(-1)?.target===i,'지목된 사람만 답변할 수 있습니다.');codeResolve(s);return;}
 if(a.type==='setupbatch'){check(d.phase==='setup'&&d.hands[i].length===0,'이미 초기 타일을 선택했거나 초기 선택 단계가 아닙니다.');check(Array.isArray(a.colors)&&a.colors.length===d.initialCount&&a.colors.every(c=>c==='black'||c==='white'),'정해진 개수만큼 색상을 선택하세요.');for(const c of ['black','white'])check(d.pool.filter(t=>t.c===c).length>=a.colors.filter(x=>x===c).length,'남은 타일이 부족합니다.');const drawn=a.colors.map(c=>codeDraw(d,c));const h=drawn.filter(t=>t.n!=='-').sort(compareCode);for(const t of drawn.filter(t=>t.n==='-'))insertCode(h,t,Math.floor(Math.random()*(h.length+1)));d.hands[i]=h;log(s,name+' 초기 타일 선택 완료');codeSetupNext(s);return;}
 check(s.turn===i,'내 차례가 아닙니다.');
 if(d.phase==='setup'||d.phase==='setup-place')fail('초기 타일은 한 번에 선택하세요. 새 버전으로 새로고침하세요.');
 if(d.phase==='place'){check(a.type==='placejoker','타일 위치를 확정하세요.');if(d.pending.n==='-')check(Number.isInteger(a.slot)&&a.slot>=0&&a.slot<=d.hands[i].length,'잘못된 위치입니다.');d.pendingSlot=a.slot;d.phase='guess';return;}
 if(d.phase==='penalty'){check(a.type==='reveal'&&Number.isInteger(a.index)&&d.hands[i][a.index]&&!d.hands[i][a.index].open,'공개할 내 타일을 선택하세요.');d.hands[i][a.index].open=true;log(s,name+' 벌칙 타일 공개');if(!codeEnd(s))codeNext(s);return;}
 if(a.type==='draw'){check(d.phase==='draw','이미 뽑았습니다.');d.lastDrawn[i]=null;if(d.pool.length){d.pending=codeDraw(d,a.color);log(s,name+' '+(d.pending.c==='black'?'검정':'흰색')+' 타일 뽑기');}d.phase=d.pending?'place':'guess';return;}
 if(a.type==='stop'){check(d.phase==='continue','정답 이후에만 종료할 수 있습니다.');codeInsertPending(s);log(s,name+' 턴 종료');codeNext(s);return;}
 check(a.type==='guess'&&['guess','continue'].includes(d.phase),'먼저 타일을 뽑거나 답변을 기다리세요.');const j=a.player,k=a.index,n=a.number;check(Number.isInteger(j)&&j>=0&&j<d.hands.length&&j!==i&&Number.isInteger(k)&&k>=0&&k<d.hands[j].length&&(Number.isInteger(n)&&n>=0&&n<=11||n==='-'&&d.jokers),'잘못된 추리 대상입니다.');check(!d.hands[j][k].open,'이미 공개된 타일입니다.');d.dialogs.push({actor:i,target:j,index:k,number:n,result:null});d.dialogs=d.dialogs.slice(-20);d.phase='answer';d.answerDeadline=now+8000;log(s,name+' → '+s.players[j].name+'의 '+(k+1)+'번 타일: '+n+'?');}
function start(s,options={}){const n=s.players.length;check(n>=2,'최소 2명이 필요합니다.');s.status='playing';s.turn=Math.floor(Math.random()*n);s.winners=[];s.logs=[];
 if(s.game==='fruit'){const deck=shuffle(range(4).flatMap(f=>[1,1,1,1,1,2,2,2,3,3,3,4,4,5].map(n=>({f,n}))));const decks=range(n).map(()=>[]);deck.forEach((c,i)=>decks[i%n].push(c));s.data={decks,piles:range(n).map(()=>[])};}
 if(s.game==='tiles'){const deck=tileDeck();s.data={hands:range(n).map(()=>deck.splice(0,14)),pool:deck,groups:[],opened:range(n).map(()=>false),passes:0,lastDrawn:{}};}
 if(s.game==='code'){const jokers=options.jokers!==false;const deck=shuffle(['black','white'].flatMap(c=>[...range(12),...(jokers?['-']:[])].map(n=>({id:c+'-'+n,c,n,open:false}))));s.data={hands:range(n).map(()=>[]),pool:deck,pending:null,pendingSlot:null,phase:'setup',first:s.turn,initialCount:n===4?3:4,jokers,dialogs:[],lastDrawn:range(n).map(()=>null),answerDeadline:null};}
 log(s,s.game==='code'?'초기 타일 선택 시작':'게임 시작 · '+s.players[s.turn].name+' 선공');}
export function expireTurn(state,now=Date.now()){
 if(state.game==='code'&&state.status==='playing'&&state.data?.phase==='answer'&&Number.isFinite(state.data.answerDeadline)&&now>=state.data.answerDeadline){const s=clone(state);codeResolve(s);return s;}
 if(state.game!=='tiles'||state.status!=='playing'||!state.turnLimit||!Number.isFinite(state.deadline)||now<state.deadline)return state;
 const s=clone(state);tileAction(s,s.turn,{type:'draw',timeout:true});resetDeadline(s,now);return s;
}
export function applyAction(state,id,a,now=Date.now()){const s=clone(state);check(a&&typeof a.type==='string','잘못된 요청입니다.');let i=s.players.findIndex(p=>p.id===id);
 if(a.type==='join'){check(s.status!=='closed','종료된 방입니다.');if(i>=0)return s;check(s.status==='waiting','이미 시작된 방입니다.');check(s.players.length<GAMES[s.game].max,'방이 가득 찼습니다.');const name=nick(a.name);check(!s.players.some(p=>p.name===name),'이미 사용 중인 닉네임입니다.');s.players.push({id,name});log(s,name+' 입장');return s;}
 check(i>=0,'방 참가자가 아닙니다.');check(s.status!=='closed','종료된 방입니다.');if(a.type==='close'){check(id===s.host,'방장만 방을 종료할 수 있습니다.');s.status='closed';s.deadline=null;s.winners=[];log(s,'방장이 방을 종료했습니다.');return s;}if(a.type==='start'){check(id===s.host&&s.status==='waiting','방장만 대기 중 시작할 수 있습니다.');if(s.game==='tiles'&&a.turnLimit!==undefined)s.turnLimit=validateLimit(a.turnLimit);start(s,a);resetDeadline(s,now);return s;}
 if(a.type==='configure'){check(s.game==='tiles'&&s.status==='waiting'&&id===s.host,'방장만 대기 중 변경할 수 있습니다.');s.turnLimit=validateLimit(a.turnLimit);return s;}
 if(a.type==='reset'){check(id===s.host&&s.status==='finished','종료 후 방장만 다시 시작할 수 있습니다.');s.status='waiting';s.data=null;s.winners=[];s.turn=0;s.logs=[];s.deadline=null;return s;}
 if(a.type==='leave'){check(s.status==='waiting'||s.status==='finished','진행 중에는 방을 유지합니다.');s.players.splice(i,1);if(s.host===id)s.host=s.players[0]?.id??null;s.winners=s.winners.filter(w=>w!==id);if(!s.players.length){s.status='closed';s.deadline=null;}return s;}
 check(s.status==='playing','게임 진행 중이 아닙니다.');if(s.game==='fruit')fruitAction(s,i,a);if(s.game==='tiles'){check(!s.turnLimit||!Number.isFinite(s.deadline)||now<s.deadline,'제한 시간이 초과되었습니다.');tileAction(s,i,{...a,timeout:false});resetDeadline(s,now);}if(s.game==='code')codeAction(s,i,a,now);return s;}
export function viewRoom(s,id){const i=s.players.findIndex(p=>p.id===id);check(i>=0,'방 참가자가 아닙니다.');let data=null;if(s.data){const d=s.data;
 if(s.game==='fruit')data={decks:d.decks.map(a=>a.length),piles:d.piles.map(a=>({count:a.length,top:top(a)??null}))};
 if(s.game==='tiles')data={counts:d.hands.map(h=>h.length),hand:d.hands[i],groups:d.groups,opened:d.opened,pool:d.pool.length,lastDrawnId:d.hands[i].some(t=>t.id===d.lastDrawn?.['p:'+id])?d.lastDrawn['p:'+id]:null};
 if(s.game==='code')data={hands:d.hands.map((h,j)=>h.map(t=>({c:t.c,n:j===i||t.open?t.n:null,open:t.open,recent:j===i&&t.id!=null&&t.id===d.lastDrawn?.[i]}))),pending:d.pending?{c:d.pending.c,n:i===s.turn?d.pending.n:null}:null,phase:d.phase,pool:{black:d.pool.filter(t=>t.c==='black').length,white:d.pool.filter(t=>t.c==='white').length},initialCount:d.initialCount??null,jokers:d.jokers??false,dialogs:d.dialogs??[],answerDeadline:d.answerDeadline??null};
 }return clone({game:s.game,host:s.host,players:s.players,status:s.status,turn:s.turn,winners:s.winners,logs:s.logs,data,me:id,turnLimit:s.turnLimit??0,deadline:s.deadline??null});}

const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type','Access-Control-Allow-Methods':'POST, OPTIONS'};
const reply=(data:Record<string,unknown>,status=200)=>new Response(JSON.stringify({...data,serverNow:Date.now()}),{status,headers:{...cors,'Content-Type':'application/json'}});
const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const roomCode=()=>Array.from(crypto.getRandomValues(new Uint8Array(6)),n=>alphabet[n%alphabet.length]).join('');
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const withHistory=(state:any,old:any)=>({...state,logs:[...(state.logs??[]),...(old.logs??[])].slice(0,25)});
const noVersion=['join','close','leave','setupbatch'];
async function access(code:string,id:string,session:string,mode:string){return await db.rpc('tableon_room_access',{p_code:code,p_player:id,p_session:session,p_mode:mode});}
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response(null,{headers:cors});
 if(req.method!=='POST')return reply({error:'POST only'},405);
 try{
  const token=req.headers.get('Authorization')?.replace(/^Bearer /i,'');if(!token)return reply({error:'로그인이 필요합니다.'},401);
  const {data:{user},error:authError}=await db.auth.getUser(token);if(authError||!user)return reply({error:'인증이 만료되었습니다.'},401);
  const raw=await req.text();if(raw.length>40000)return reply({error:'요청이 너무 큽니다.'},413);const a=JSON.parse(raw);const id=user.id;
  if(!a||typeof a.type!=='string')return reply({error:'잘못된 요청입니다.'},400);
  const session=a.presenceId??id;if(typeof session!=='string'||!uuid.test(session))return reply({error:'잘못된 접속 세션입니다.'},400);
  if(a.type==='create'){
   const state=createRoom(a.game,id,a.name,a.turnLimit??0);
   for(let j=0;j<5;j++){
    const code=roomCode();const {error}=await db.from('game_rooms').insert({code,state,version:0});
    if(!error){const {data:attached,error:attachError}=await access(code,id,session,'attach');if(attachError||!attached?.member){console.error(attachError);return reply({error:'방 접속 등록 실패'},500);}return reply({code,version:attached.version,room:viewRoom(attached.state,id)});}
    if(error.code!=='23505'){console.error(error);return reply({error:'방 생성 실패'},500)}
   }return reply({error:'방 코드 생성 실패'},503);
  }
  const code=String(a.code??'').toUpperCase();if(!/^[A-Z0-9]{6}$/.test(code))return reply({error:'방 코드는 6자리입니다.'},400);
  if(a.type==='detach'){
   const {data:row,error}=await access(code,id,session,'detach');if(error){console.error(error);return reply({error:'접속 해제 실패'},500)}
   if(!row)return reply({error:'방을 찾을 수 없습니다.'},404);if(!row.member)return reply({error:'방 참가자가 아닙니다.'},403);return reply({ok:true});
  }
  for(let attempt=0;attempt<8;attempt++){
   const mode=['join','close','leave'].includes(a.type)?'read':a.type==='view'&&a.attach===true?'attach':'touch';
   const {data:row,error}=await access(code,id,session,mode);if(error){console.error(error);return reply({error:'방 조회 실패'},500)}if(!row)return reply({error:'방을 찾을 수 없습니다.'},404);
   if(a.type==='chat'){
    const player=row.state.players.find((p:{id:string,name:string})=>p.id===id);if(!player||row.state.status==='closed')return reply({error:'채팅할 수 없는 방입니다.'},403);
    const body=typeof a.message==='string'?a.message.trim():'';if(!body||body.length>300)return reply({error:'메시지는 1~300자입니다.'},400);
    const {error:chatError}=await db.from('room_chat').insert({code,sender:id,nickname:player.name,body});if(chatError){console.error(chatError);return reply({error:'채팅 전송 실패'},500)}return reply({ok:true});
   }
   // Only new messages are persisted by the SQL trigger; historical logs are
   // hydrated for the response, never written back into the room JSON.
   const base={...row.state,logs:[]};const now=Date.now();
   if(!['join','close','leave'].includes(a.type)&&row.member){
    const expired=expireTurn(base,now);
    if(expired!==base){
     const {data:changed,error:expiryError}=await db.from('game_rooms').update({state:expired,version:row.version+1,updated_at:new Date(now).toISOString()}).eq('code',code).eq('version',row.version).select('version').maybeSingle();
     if(expiryError){console.error(expiryError);return reply({error:'시간 초과 처리 실패'},500)}
     if(!changed)continue;
     return reply({code,version:changed.version,room:viewRoom(withHistory(expired,row.state),id),timedOut:true});
    }
   }
   if(a.type==='view')return reply({code,version:row.version,room:viewRoom(row.state,id)});
   if(!noVersion.includes(a.type)&&(!Number.isInteger(a.version)||a.version!==row.version))return reply({error:'게임 상태가 변경되었습니다. 다시 시도하세요.',conflict:true},409);
   const state=applyAction(base,id,a,now);
   if(state.status==='closed'){
    // applyAction already checked the host / permanent-leave permissions.
    const {data:deleted,error:deleteError}=await db.from('game_rooms').delete().eq('code',code).eq('version',row.version).select('code').maybeSingle();
    if(deleteError){console.error(deleteError);return reply({error:'방 삭제 실패'},500)}if(!deleted)continue;
    return reply({code,version:row.version+1,room:a.type==='leave'?null:viewRoom(withHistory(state,row.state),id)});
   }
   if(a.type==='join'&&JSON.stringify(state)===JSON.stringify(base)){
    const {data:attached,error:attachError}=await access(code,id,session,'attach');if(attachError){console.error(attachError);return reply({error:'방 접속 등록 실패'},500)}if(!attached)return reply({error:'방을 찾을 수 없습니다.'},404);if(!attached.member)return reply({error:'방 참가자가 아닙니다.'},403);return reply({code,version:attached.version,room:viewRoom(attached.state,id)});
   }
   const {data:changed,error:updateError}=await db.from('game_rooms').update({state,version:row.version+1,updated_at:new Date().toISOString()}).eq('code',code).eq('version',row.version).select('version').maybeSingle();
   if(updateError){console.error(updateError);return reply({error:'게임 저장 실패'},500)}
   if(changed){
    if(a.type==='join'){const {data:attached,error:attachError}=await access(code,id,session,'attach');if(attachError){console.error(attachError);return reply({error:'방 접속 등록 실패'},500)}if(!attached)return reply({error:'방을 찾을 수 없습니다.'},404);if(!attached.member)return reply({error:'방 참가자가 아닙니다.'},403);return reply({code,version:attached.version,room:viewRoom(attached.state,id)});}
    return reply({code,version:changed.version,room:a.type==='leave'?null:viewRoom(withHistory(state,row.state),id)});
   }
   if(!noVersion.includes(a.type))return reply({error:'다른 플레이어가 먼저 행동했습니다.',conflict:true},409);
  }return reply({error:'동시 접속으로 입장이 지연되었습니다. 다시 시도하세요.',conflict:true},409);
 }catch(e){return reply({error:e instanceof Error?e.message:'요청 처리 실패'},400)}
});
