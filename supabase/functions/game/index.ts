import { createClient } from 'npm:@supabase/supabase-js@2';
import {createRoom,applyAction,viewRoom,expireTurn} from './engine.mjs';
const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type','Access-Control-Allow-Methods':'POST, OPTIONS'};
const reply=(data:unknown,status=200)=>new Response(JSON.stringify({...data as Record<string,unknown>,serverNow:Date.now()}),{status,headers:{...cors,'Content-Type':'application/json'}});
const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const roomCode=()=>Array.from(crypto.getRandomValues(new Uint8Array(6)),n=>alphabet[n%alphabet.length]).join('');
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response(null,{headers:cors});
 if(req.method!=='POST')return reply({error:'POST only'},405);
 try{
  const token=req.headers.get('Authorization')?.replace(/^Bearer /i,'');if(!token)return reply({error:'로그인이 필요합니다.'},401);
  const {data:{user},error:authError}=await db.auth.getUser(token);if(authError||!user)return reply({error:'인증이 만료되었습니다.'},401);
  const raw=await req.text();if(raw.length>40000)return reply({error:'요청이 너무 큽니다.'},413);const a=JSON.parse(raw);const id=user.id;
  if(a.type==='create'){
   const state=createRoom(a.game,id,a.name,a.turnLimit??0);
   for(let j=0;j<5;j++){const code=roomCode();const {error}=await db.from('game_rooms').insert({code,state,version:0});if(!error)return reply({code,version:0,room:viewRoom(state,id)});if(error.code!=='23505'){console.error(error);return reply({error:'방 생성 실패'},500)}}return reply({error:'방 코드 생성 실패'},503);
  }
  const code=String(a.code??'').toUpperCase();if(!/^[A-Z0-9]{6}$/.test(code))return reply({error:'방 코드는 6자리입니다.'},400);
  for(let attempt=0;attempt<8;attempt++){
   const {data:row,error}=await db.from('game_rooms').select('state,version').eq('code',code).maybeSingle();if(error){console.error(error);return reply({error:'방 조회 실패'},500)}if(!row)return reply({error:'방을 찾을 수 없습니다.'},404);
   if(a.type==='chat'){
    const player=row.state.players.find((p:{id:string,name:string})=>p.id===id);if(!player||row.state.status==='closed')return reply({error:'채팅할 수 없는 방입니다.'},403);
    const body=typeof a.message==='string'?a.message.trim():'';if(!body||body.length>300)return reply({error:'메시지는 1~300자입니다.'},400);
    const {error:chatError}=await db.from('room_chat').insert({code,sender:id,nickname:player.name,body});if(chatError){console.error(chatError);return reply({error:'채팅 전송 실패'},500)}return reply({ok:true});
   }
   // Only room members may advance an expired turn. CAS ensures one penalty.
   const now=Date.now();
   if(!['close','leave'].includes(a.type)&&row.state.players.some((p:{id:string})=>p.id===id)){
    const expired=expireTurn(row.state,now);
    if(expired!==row.state){
     const {data:changed,error:expiryError}=await db.from('game_rooms').update({state:expired,version:row.version+1,updated_at:new Date(now).toISOString()}).eq('code',code).eq('version',row.version).select('version').maybeSingle();
     if(expiryError){console.error(expiryError);return reply({error:'시간 초과 처리 실패'},500)}
     if(!changed)continue;
     return reply({code,version:changed.version,room:viewRoom(expired,id),timedOut:true});
    }
   }
   if(a.type==='view')return reply({code,version:row.version,room:viewRoom(row.state,id)});
   if(!['join','close','leave','setupbatch'].includes(a.type)&&(!Number.isInteger(a.version)||a.version!==row.version))return reply({error:'게임 상태가 변경되었습니다. 다시 시도하세요.',conflict:true},409);
   const state=applyAction(row.state,id,a,now);
   if(a.type==='join'&&JSON.stringify(state)===JSON.stringify(row.state))return reply({code,version:row.version,room:viewRoom(state,id)});
   const {data:changed,error:updateError}=await db.from('game_rooms').update({state,version:row.version+1,updated_at:new Date().toISOString()}).eq('code',code).eq('version',row.version).select('version').maybeSingle();
   if(updateError){console.error(updateError);return reply({error:'게임 저장 실패'},500)}
   if(changed)return reply({code,version:changed.version,room:a.type==='leave'?null:viewRoom(state,id)});
   if(!['join','close','leave','setupbatch'].includes(a.type))return reply({error:'다른 플레이어가 먼저 행동했습니다.',conflict:true},409);
  }return reply({error:'동시 접속으로 입장이 지연되었습니다. 다시 시도하세요.',conflict:true},409);
 }catch(e){return reply({error:e instanceof Error?e.message:'요청 처리 실패'},400)}
});
