import QRCode from "npm:qrcode@1.5.4";
const city = "tokyo";
const seoul = city === "seoul";
const title = seoul ? "THE YARN FAIR IN SEOUL™" : "THE YARN FAIR IN TOKYO™";
const venue = seoul ? "SJ KUNSTHALLE · 09:00–19:00" : "WITH HARAJUKU HALL";
const eventEnd = Date.parse(seoul ? "2027-03-17T19:00:00+09:00" : "2027-03-25T17:00:00+09:00");
const replyTo = seoul ? "theyarnfairinseoul@gmail.com" : "theyarnfairintokyo@gmail.com";
const escape = (s: unknown) => String(s ?? "").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");
const after = (ms: number) => new Date(Date.now()+ms).toISOString();
function nextDay() { const d=new Date(); d.setUTCHours(24,5,0,0); return d.toISOString(); }
function nextMonth() { const d=new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth()+1); d.setUTCHours(0,5,0,0); return d.toISOString(); }
function errorCode(body:any) { return typeof body?.name==="string" && /^[a-z0-9_]{1,70}$/.test(body.name) ? body.name : ""; }
export function classify(status:number, code:string, retryAfter:string|null) {
 if (status===429) {
  const next=code==="daily_quota_exceeded" ? nextDay() : code==="monthly_quota_exceeded" ? nextMonth() : after(Math.max(120,Math.min(3600, Number(retryAfter)||0))*1000);
  return {outcome:"retry",error:code||"rate_limit",next,block:next};
 }
 if (status===401||status===403) {const next=after(3600000);return {outcome:"retry",error:"provider_configuration_"+status,next,block:next};}
 if (status>=500||status===408||status===409) return {outcome:"uncertain",error:"provider_"+status,next:after(300000),block:after(120000)};
 return {outcome:"review",error:"provider_"+status+(code?"_"+code:""),next:null,block:null};
}
async function message(job:any,from:string) {
 const local=job.language===(seoul?"ko":"ja");
 const token=String(job.qr_token);
 if(!/^[a-f0-9-]{36}$/i.test(token)||!Array.isArray(job.visit_dates)||!job.visit_dates.every((d:unknown)=>/^2027-03-\d{2}$/.test(String(d)))||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(job.recipient)) throw new Error("invalid_job");
 const link=seoul?"https://the-yarn-fair-in-seoul.com/registration#pass="+encodeURIComponent(token):"https://the-yarn-fair-in-tokyo.com/checkin.html?token="+encodeURIComponent(token);
 const dataUrl=await QRCode.toDataURL(link,{width:520,margin:4,errorCorrectionLevel:"M"});
 const content=dataUrl.split(",")[1];
 const hello=local?(seoul?escape(job.full_name)+"님":escape(job.full_name)+" 様"):"Dear "+escape(job.full_name)+",";
 const confirmed=local?(seoul?"방문 등록이 완료되었습니다.":"来場登録が完了しました。"):"Your visitor registration is confirmed.";
 const present=local?(seoul?"현장 접수처에 QR 코드 또는 등록 번호를 보여 주세요.":"会場受付でQRコードまたは受付番号をご提示ください。"):"Present the QR code or registration number at reception.";
 const number=local?(seoul?"등록 번호":"受付番号"):"Registration number";
 const dates=local?(seoul?"방문 예정일":"来場予定日"):"Visit dates";
 const download=local?(seoul?"첨부된 QR 코드를 저장하거나 인쇄할 수 있습니다.":"添付のQRコード画像を保存・印刷できます。"):"You can save or print the attached QR code.";
 const open=seoul?`<p><a href="${escape(link)}">${local?"입장권 열기":"Open admission pass"}</a></p>`:"";
 const subject=local?(seoul?"["+title+"] 방문 등록 완료":"【"+title+"】来場登録完了"):"Visitor registration confirmed | "+title;
 return {from,to:[job.recipient],reply_to:replyTo,subject,
  text:[title,hello,confirmed,number+": "+job.registration_number,dates+": "+job.visit_dates.join(", "),venue,present,download,...(seoul?[link]:[])].join("\n"),
  html:`<div style="font-family:Arial,sans-serif;color:#354858;line-height:1.6"><h2>${title}</h2><p>${hello}</p><p>${confirmed}</p><p><strong>${number}:</strong> ${escape(job.registration_number)}<br><strong>${dates}:</strong> ${escape(job.visit_dates.join(", "))}<br>${venue}</p><p>${present}</p><p><img src="cid:visitor-qr" alt="Visitor QR code" width="260" height="260"></p><p>${download}</p>${open}</div>`,
  attachments:[{filename:"visitor-qr-inline.png",content,content_id:"visitor-qr"},{filename:"THE-YARN-FAIR-"+job.registration_number+".png",content}]};
}
export async function handle(request:Request,env:any,send=fetch) {
 if(request.method!=="POST") return new Response(null,{status:405});
 const token=request.headers.get("x-registration-worker-token")||"";
 if(!/^[a-f0-9]{64}$/.test(token)) return new Response(null,{status:401});
 const url=env.get("SUPABASE_URL");
 let key=env.get("SUPABASE_SERVICE_ROLE_KEY");
 try {key=JSON.parse(env.get("SUPABASE_SECRET_KEYS")||"{}").default||key;}catch{}
 if(!url||!key)return new Response(null,{status:503});
 const headers:any={apikey:key,"Content-Type":"application/json"};if(!key.startsWith("sb_secret_"))headers.Authorization="Bearer "+key;
 async function rpc(name:string,body:any){const r=await send(url+"/rest/v1/rpc/"+name,{method:"POST",headers,body:JSON.stringify(body),signal:AbortSignal.timeout(7000)});if(!r.ok)throw new Error("rpc_"+name+"_"+r.status);return r.json();}
 try {
  if(await rpc("registration_mail_authorize",{p_token:token})!==true)return new Response(null,{status:401});
  const apiKey=env.get("RESEND_API_KEY"),from=env.get("RESEND_FROM_EMAIL");
  if(!apiKey||!from){console.warn("Registration mail provider is not configured");return new Response(null,{status:503});}
  let sent=0,review=0,retried=0;
  const until=Date.now()+40000;
  for(let i=0;i<10&&Date.now()<until;i++){
   const [job]=await rpc("registration_mail_claim",{});
   if(!job)break;
   const finish=async(outcome:string,error:string|null,provider:string|null,next:string|null,block:string|null)=> {
     if(await rpc("registration_mail_finish",{p_id:job.registration_id,p_lease:job.lease,p_outcome:outcome,p_error:error,p_provider:provider,p_next:next,p_block:block})!==true)throw new Error("lease_lost");
   };
   if(Date.now()>=eventEnd){await finish("review","event_closed",null,null,null);review++;continue;}
   let payload;
   try{payload=await message(job,from);}catch{await finish("review","invalid_job_or_qr",null,null,null);review++;continue;}
   let response:Response;
   try{response=await send("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+apiKey,"Content-Type":"application/json","Idempotency-Key":"registration-"+city+"-"+job.registration_id},body:JSON.stringify(payload),signal:AbortSignal.timeout(7000)});}
   catch{await finish("uncertain","network_or_timeout",null,after(300000),after(120000));retried++;break;}
   const body=await response.json().catch(()=>null);
   if(response.ok&&typeof body?.id==="string"&&body.id){await finish("sent",null,body.id,null,null);sent++;continue;}
   if(response.ok){await finish("uncertain","provider_response_unknown",null,after(300000),after(120000));retried++;break;}
   const p=classify(response.status,errorCode(body),response.headers.get("retry-after"));
   await finish(p.outcome,p.error,null,p.next,p.block);
   if(p.outcome==="review")review++;else retried++;
   if(p.block)break;
  }
  return Response.json({sent,retried,review});
 }catch{console.error("Registration mail worker failed");return new Response(null,{status:503});}
}
