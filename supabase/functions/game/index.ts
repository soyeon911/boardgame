import { createClient } from 'npm:@supabase/supabase-js@2';
import {createRoom,applyAction,viewRoom,expireTurn} from './engine.mjs';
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
