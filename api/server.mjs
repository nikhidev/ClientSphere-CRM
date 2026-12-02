import express from "express";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import {randomUUID,createHmac,timingSafeEqual} from "node:crypto";
import {z,ZodError} from "zod";
import {pool,one,rows,transaction} from "./db.mjs";
import {authRoutes,currentAccount} from "./auth.mjs";

const app=express(), root="/api/v1";
const route=fn=>(req,res,next)=>Promise.resolve().then(()=>fn(req,res)).catch(next);
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
const uuid=z.uuid(), title=z.string().trim().min(1).max(160), email=z.email().max(254).transform(v=>v.toLowerCase());
const stage=z.enum(["new","qualified","proposal","won","lost"]), amount=z.number().int().min(0).max(1e11);
const leadSchema=z.object({name:title,email,company:title,source:title.default("manual")});
const dealSchema=z.object({title,amountCents:amount,closeDate:z.iso.date(),companyId:uuid.optional(),contactId:uuid.optional(),customFields:z.record(z.string().max(60),z.string().max(300)).optional()});
const sales=["sales","manager","admin"], writers=[...sales,"marketing"], managers=["manager","admin"];
function allow(u,roles){if(!roles.includes(u.role)) fail(403,"This action is restricted.");}
function opportunityView(u,item){
 if(sales.includes(u.role))return item;
 const {amount_cents,custom_fields,...visibleFields}=item;
 return visibleFields;
}
const scope=u=>[u.org_id,u.id,u.role,u.team];
const visibility=table=>`(o.owner_id=$2 OR $3='admin' OR ($3='manager' AND m.team=$4)${table==="opportunities"?" OR EXISTS(SELECT 1 FROM opportunity_team t WHERE t.org_id=$1 AND t.opportunity_id=o.id AND t.member_id=$2)":""})`;
const id=req=>uuid.parse(req.params.id);
const audit=(db,u,action,record,detail={})=>db.query("INSERT INTO audit(org_id,actor_id,action,record_id,detail) VALUES($1,$2,$3,$4,$5)",[u.org_id,u.id,action,record,JSON.stringify(detail)]);
async function visible(db,table,u,record,lock=false){
 const item=await one(db,`SELECT o.* FROM ${table} o JOIN members m ON m.id=o.owner_id WHERE o.org_id=$1 AND ${visibility(table)} AND o.id=$5 ${lock?"FOR UPDATE OF o":""}`,[...scope(u),record]);
 if(!item)fail(404,"Record unavailable.");return item;
}
async function analytics(path,body){
 let result;
 try{result=await fetch((process.env.ANALYTICS_URL??"http://127.0.0.1:43982")+path,{method:"POST",headers:{"Content-Type":"application/json","X-Service-Key":process.env.SERVICE_KEY??""},body:JSON.stringify(body),signal:AbortSignal.timeout(2500)});}
 catch{fail(503,"Sales intelligence is unavailable.");}
 if(result.status===422)fail(400,"Invalid intelligence input.");
 if(!result.ok)fail(503,"Sales intelligence is unavailable.");
 return result.json();
}
function get(path,fn){app.get(root+path,route(async(req,res)=>res.json(await fn(req,req.user))));}
function post(path,fn,code=200){app.post(root+path,route(async(req,res)=>res.status(code).json(await fn(req,req.user))));}
function patch(path,fn){app.patch(root+path,route(async(req,res)=>res.json(await fn(req,req.user))));}
app.disable("x-powered-by");
app.use(helmet(),cookieParser(),(req,res,next)=>{
 const start=Date.now();req.requestId=randomUUID();res.set("X-Request-Id",req.requestId).set("Cache-Control","no-store");
 res.on("finish",()=>console.log(JSON.stringify({id:req.requestId,method:req.method,path:req.path,status:res.statusCode,ms:Date.now()-start})));
 if(["POST","PATCH"].includes(req.method)&&!req.is("application/json"))return next(Object.assign(new Error("Send JSON."),{status:415}));
 next();
},express.json({limit:"200kb",verify(req,_res,bytes){if(req.originalUrl.startsWith(root+"/webhooks/"))req.rawBody=bytes;}}));
app.get("/health",(_req,res)=>res.json({status:"ok"}));
app.get("/ready",route(async(_req,res)=>{await pool.query("SELECT 1 FROM orgs LIMIT 1");res.json({status:"ready"});}));
const loginWindows=new Map();
app.use([root+"/auth/login",root+"/auth/register"],(req,res,next)=>{
 const now=Date.now();for(const [key,v] of loginWindows)if(v.end<=now)loginWindows.delete(key);
 const entry=loginWindows.get(req.ip)??{end:now+60000,count:0};entry.count++;loginWindows.set(req.ip,entry);
 if(entry.count>20)return res.status(429).json({error:"Try again in one minute."});next();
});
authRoutes(app,route,fail);
const addLead=(db,u,v,score,duplicate="")=>one(db,`INSERT INTO leads(org_id,owner_id,name,email,company,source,score) VALUES($1,$2,$3,$4,$5,$6,$7) ${duplicate} RETURNING *`,[u.org_id,u.id,v.name,v.email,v.company,v.source,score]);
post("/webhooks/:kind",async req=>{
 const kind=z.enum(["lead","call","email","meeting"]).parse(req.params.kind);
 const key=process.env.CRM_WEBHOOK_SECRET??"", signature=req.get("X-CRM-Signature")?.match(/^(\d{10})\.([a-f0-9]{64})$/);
 if(key.length<32)fail(404,"Integration disabled.");
 if(!signature||!req.rawBody||Math.abs(Date.now()/1000-Number(signature[1]))>300)fail(401,"Invalid signature.");
 if(!timingSafeEqual(createHmac("sha256",key).update(signature[1]+".").update(req.rawBody).digest(),Buffer.from(signature[2],"hex")))fail(401,"Invalid signature.");
 const v=z.object({eventId:uuid,orgId:uuid,ownerId:uuid,data:z.unknown()}).parse(req.body);
 return transaction(async db=>{
  const u=await one(db,"SELECT id,org_id FROM members WHERE org_id=$1 AND id=$2",[v.orgId,v.ownerId]);
  if(!u)fail(404,"Integration account unavailable.");
  const args=[v.orgId,v.eventId], event=await one(db,"INSERT INTO inbound_events(org_id,event_key,kind) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING event_key",[...args,kind]);
  if(!event){const old=await one(db,"SELECT kind,record_id FROM inbound_events WHERE org_id=$1 AND event_key=$2",args);if(old.kind!==kind)fail(409,"Event ID already used.");return {id:old.record_id};}
  let item;
  if(kind==="lead"){
   const data=leadSchema.parse(v.data);
   item=await addLead(db,u,data,35,"ON CONFLICT(org_id,email) DO NOTHING")??await one(db,"SELECT id FROM leads WHERE org_id=$1 AND email=$2",[v.orgId,data.email]);
  }else{
   const data=z.object({opportunityId:uuid,subject:title}).parse(v.data);
   if(!await one(db,"SELECT id FROM opportunities WHERE org_id=$1 AND id=$2",[v.orgId,data.opportunityId]))fail(404,"Opportunity unavailable.");
   item=await one(db,"INSERT INTO activities(org_id,opportunity_id,author_id,kind,subject,external_key) VALUES($1,$2,$3,$4,$5,$6) RETURNING id",[v.orgId,data.opportunityId,u.id,kind,data.subject,v.eventId]);
  }
  await db.query("UPDATE inbound_events SET record_id=$3 WHERE org_id=$1 AND event_key=$2",[...args,item.id]);
  await audit(db,u,"integration."+kind,item.id);return {id:item.id};
 });
});
app.use(root,(req,_res,next)=>currentAccount(req).then(u=>{if(!u)fail(401,"Sign in to continue.");req.user=u;next();}).catch(next));
get("/me",(_req,u)=>u);
for(const table of ["leads","contacts","opportunities"]){
 get("/"+table,(req,u)=>{
  const page=z.coerce.number().int().min(1).max(500).parse(req.query.page??1),q=z.string().max(100).parse(req.query.q??"");
  const label=table==="opportunities"?"title":"name";
  return rows(pool,`SELECT o.* FROM ${table} o JOIN members m ON m.id=o.owner_id WHERE o.org_id=$1 AND ${visibility(table)} AND position(lower($5) in lower(o.${label}))>0 ORDER BY o.${label},o.id LIMIT 100 OFFSET $6`,[...scope(u),q,(page-1)*100])
    .then(items=>table==="opportunities"?items.map(item=>opportunityView(u,item)):items);
 });
 get("/"+table+"/:id",async(req,u)=>{
   const item=await visible(pool,table,u,id(req));
   return table==="opportunities"?opportunityView(u,item):item;
 });
}
get("/companies",(_req,u)=>rows(pool,"SELECT id,name,domain FROM companies WHERE org_id=$1 ORDER BY name LIMIT 100",[u.org_id]));
get("/companies/:id/contacts",(req,u)=>rows(pool,`SELECT o.id,o.name,o.email,a.title FROM affiliations a JOIN contacts o ON o.id=a.contact_id JOIN members m ON m.id=o.owner_id WHERE a.org_id=$1 AND a.company_id=$5 AND ${visibility("contacts")}`,[...scope(u),id(req)]));
post("/companies",(req,u)=>transaction(async db=>{
 allow(u,writers);const v=z.object({name:title,domain:z.string().toLowerCase().regex(/^[a-z0-9.-]+$/).max(253).optional()}).parse(req.body);
 const item=await one(db,"INSERT INTO companies(org_id,name,domain) VALUES($1,$2,$3) RETURNING *",[u.org_id,v.name,v.domain]);
 await audit(db,u,"company.created",item.id);return item;
}),201);
patch("/companies/:id",(req,u)=>transaction(async db=>{
 allow(u,managers);
 const input=z.object({name:title,domain:z.string().toLowerCase().regex(/^[a-z0-9.-]+$/).max(253).optional()}).parse(req.body);
 const item=await one(db,"UPDATE companies SET name=$1,domain=$2 WHERE id=$3 AND org_id=$4 RETURNING id,name,domain",[input.name,input.domain,id(req),u.org_id]);
 if(!item)fail(404,"Company unavailable.");
 await audit(db,u,"company.updated",item.id);
 return item;
}));
const person=z.object({name:title,email});
post("/contacts",(req,u)=>transaction(async db=>{
 allow(u,writers);const v=person.parse(req.body);
 const item=await one(db,"INSERT INTO contacts(org_id,owner_id,name,email) VALUES($1,$2,$3,$4) RETURNING *",[u.org_id,u.id,v.name,v.email]);
 await audit(db,u,"contact.created",item.id);return item;
}),201);
for(const table of ["contacts","leads"])patch("/"+table+"/:id",(req,u)=>transaction(async db=>{
 allow(u,writers);const v=person.parse(req.body),old=await visible(db,table,u,id(req),true);
 if(table==="leads"&&old.status!=="open")fail(409,"Lead is not open.");
 const item=await one(db,`UPDATE ${table} SET name=$1,email=$2 WHERE id=$3 RETURNING *`,[v.name,v.email,old.id]);
 await audit(db,u,table+".updated",item.id);return item;
}));
async function references(db,u,v){
 if(v.companyId&&!await one(db,"SELECT 1 FROM companies WHERE org_id=$1 AND id=$2",[u.org_id,v.companyId]))fail(404,"Company unavailable.");
 if(v.contactId)await visible(db,"contacts",u,v.contactId);
}
post("/companies/:id/contacts",(req,u)=>transaction(async db=>{
 allow(u,writers);const v=z.object({contactId:uuid,title}).parse(req.body),companyId=id(req);
 await references(db,u,{companyId,contactId:v.contactId});
 await db.query("INSERT INTO affiliations VALUES($1,$2,$3,$4) ON CONFLICT(org_id,contact_id,company_id) DO UPDATE SET title=EXCLUDED.title",[u.org_id,v.contactId,companyId,v.title]);
 await audit(db,u,"company.linked",companyId,{contact:v.contactId});return {linked:true};
}));
post("/leads",async(req,u)=>{
 allow(u,writers);const v=leadSchema.parse(req.body),{score}=await analytics("/score",v);
 return transaction(async db=>{const item=await addLead(db,u,v,score);await audit(db,u,"lead.created",item.id);return item;});
},201);
post("/leads/:id/archive",(req,u)=>transaction(async db=>{
 allow(u,writers);const item=await visible(db,"leads",u,id(req),true);
 if(item.status!=="open")fail(409,"Lead is not open.");
 await db.query("UPDATE leads SET status='archived' WHERE id=$1",[item.id]);await audit(db,u,"lead.archived",item.id);return {archived:true};
}));
get("/members",(_req,u)=>{allow(u,sales);return rows(pool,"SELECT id,email,team,role FROM members WHERE org_id=$1 AND ($2='admin' OR team=$3) ORDER BY email",[u.org_id,u.role,u.team]);});
async function teamMember(db,u,member){
 const item=await one(db,"SELECT id,role FROM members WHERE org_id=$1 AND id=$2 AND ($3='admin' OR team=$4)",[u.org_id,member,u.role,u.team]);
 if(!item)fail(404,"Team member unavailable.");return item;
}
post("/leads/:id/assign",(req,u)=>transaction(async db=>{
 allow(u,managers);const v=z.object({ownerId:uuid}).parse(req.body),item=await visible(db,"leads",u,id(req),true);
 if(item.status!=="open")fail(409,"Lead is not open.");
 const user=await teamMember(db,u,v.ownerId);allow(user,sales);
 await db.query("UPDATE leads SET owner_id=$1 WHERE id=$2",[v.ownerId,item.id]);await audit(db,u,"lead.assigned",item.id,{previousOwner:item.owner_id,ownerId:v.ownerId});return {assigned:true};
}));
post("/imports",async(req,u)=>{
 allow(u,writers);const v=z.object({csvText:z.string().min(1).max(100000),commit:z.boolean().default(false)}).parse(req.body);
 const result=await analytics("/import",{csv_text:v.csvText});
 const matches=await rows(pool,"SELECT email FROM leads WHERE org_id=$1 AND email=ANY($2::text[]) UNION SELECT email FROM contacts WHERE org_id=$1 AND email=ANY($2::text[])",[u.org_id,result.rows.map(item=>item.email)]);
 const duplicates=new Set(matches.map(x=>x.email)), eligible=result.rows.filter(x=>!duplicates.has(x.email));
 const inserted=v.commit?await transaction(async db=>{
  let count=0;
  for(const item of eligible){
   if(await one(db,"SELECT 1 FROM contacts WHERE org_id=$1 AND email=$2",[u.org_id,item.email]))continue;
   const created=await addLead(db,u,item,item.score,"ON CONFLICT(org_id,email) DO NOTHING");
   if(created){count++;await audit(db,u,"lead.imported",created.id);}
  }
  return count;
 }):0;
 return {valid:eligible.length,duplicates:[...duplicates],errors:result.errors,inserted};
});
function addDeal(db,u,v,owner=u.id){return one(db,"INSERT INTO opportunities(org_id,owner_id,title,amount_cents,close_date,company_id,contact_id,stage,custom_fields) VALUES($1,$2,$3,$4,$5,$6,$7,'new',$8) RETURNING *",[u.org_id,owner,v.title,v.amountCents,v.closeDate,v.companyId,v.contactId,JSON.stringify(v.customFields??{})]);}
post("/leads/:id/convert",(req,u)=>transaction(async db=>{
 allow(u,sales);const v=dealSchema.pick({title:true,amountCents:true,closeDate:true}).parse(req.body),lead=await visible(db,"leads",u,id(req),true);
 if(lead.status==="converted")return {id:lead.opportunity_id};
 if(lead.status!=="open")fail(409,"Lead is not open.");
 const company=await one(db,"INSERT INTO companies(org_id,name) VALUES($1,$2) ON CONFLICT(org_id,lower(name)) DO UPDATE SET name=companies.name RETURNING id",[u.org_id,lead.company]);
 const contact=await one(db,"INSERT INTO contacts(org_id,owner_id,name,email) VALUES($1,$2,$3,$4) ON CONFLICT(org_id,email) DO UPDATE SET name=contacts.name RETURNING id,owner_id",[u.org_id,lead.owner_id,lead.name,lead.email]);
 if(contact.owner_id!==lead.owner_id)await visible(db,"contacts",u,contact.id);
 await db.query("INSERT INTO affiliations VALUES($1,$2,$3,'Primary contact') ON CONFLICT DO NOTHING",[u.org_id,contact.id,company.id]);
 const deal=await addDeal(db,u,{...v,companyId:company.id,contactId:contact.id},lead.owner_id);
 await db.query("UPDATE leads SET status='converted',opportunity_id=$1 WHERE id=$2",[deal.id,lead.id]);await audit(db,u,"lead.converted",lead.id,{opportunity:deal.id});return deal;
}));
post("/opportunities",(req,u)=>transaction(async db=>{
 allow(u,sales);const v=dealSchema.parse(req.body);await references(db,u,v);const item=await addDeal(db,u,v);await audit(db,u,"opportunity.created",item.id);return item;
}),201);
patch("/opportunities/:id",(req,u)=>transaction(async db=>{
 allow(u,sales);const v=dealSchema.parse(req.body),item=await visible(db,"opportunities",u,id(req),true);
 if(item.closed_at)fail(409,"Closed opportunity.");await references(db,u,v);
 const changed=await one(db,"UPDATE opportunities SET title=$1,amount_cents=$2,close_date=$3,company_id=$4,contact_id=$5,custom_fields=COALESCE($6,custom_fields) WHERE id=$7 RETURNING *",[v.title,v.amountCents,v.closeDate,v.companyId,v.contactId,v.customFields?JSON.stringify(v.customFields):null,item.id]);await audit(db,u,"opportunity.updated",item.id);return changed;
}));
const transitions={new:["qualified","lost"],qualified:["proposal","lost"],proposal:["won","lost"],won:[],lost:[]};
post("/opportunities/:id/stage",(req,u)=>transaction(async db=>{
 allow(u,sales);const {next}=z.object({next:stage}).parse(req.body),item=await visible(db,"opportunities",u,id(req),true);
 if(next===item.stage)return item;if(!transitions[item.stage].includes(next))fail(409,"This transition is not allowed.");
 const out=await one(db,"UPDATE opportunities SET stage=$1,closed_at=CASE WHEN $1 IN ('won','lost') THEN now() END WHERE id=$2 RETURNING *",[next,item.id]);
 await db.query("INSERT INTO jobs(org_id,rule_id,opportunity_id,run_at) SELECT org_id,id,$1,now()+delay_minutes*interval '1 minute' FROM rules WHERE org_id=$2 AND trigger_stage=$3 AND minimum_cents<=$4 ON CONFLICT DO NOTHING",[item.id,u.org_id,next,item.amount_cents]);
 await audit(db,u,"opportunity.stage",item.id,{from:item.stage,to:next});return out;
}));
post("/opportunities/:id/share",(req,u)=>transaction(async db=>{
 allow(u,sales);const v=z.object({memberId:uuid}).parse(req.body),item=await visible(db,"opportunities",u,id(req),true);
 if(item.owner_id!==u.id&&!managers.includes(u.role))fail(403,"Sharing requires the owner or a manager.");
 await teamMember(db,u,v.memberId);
 await db.query("INSERT INTO opportunity_team VALUES($1,$2,$3) ON CONFLICT DO NOTHING",[u.org_id,item.id,v.memberId]);
 await audit(db,u,"opportunity.shared",item.id,{memberId:v.memberId});return {shared:true};
}));
get("/opportunities/:id/activities",async(req,u)=>{
 const item=await visible(pool,"opportunities",u,id(req));
 return rows(pool,"SELECT id,kind,subject,due_at,completed_at,created_at FROM activities WHERE org_id=$1 AND opportunity_id=$2 ORDER BY created_at DESC LIMIT 100",[u.org_id,item.id]);
});
post("/opportunities/:id/activities",(req,u)=>transaction(async db=>{
 const v=z.object({kind:z.enum(["task","call","email","note","meeting"]),subject:title,dueAt:z.iso.datetime().optional()}).parse(req.body),deal=await visible(db,"opportunities",u,id(req),true);
 const item=await one(db,"INSERT INTO activities(org_id,opportunity_id,author_id,kind,subject,due_at) VALUES($1,$2,$3,$4,$5,$6) RETURNING id",[u.org_id,deal.id,u.id,v.kind,v.subject,v.dueAt]);await audit(db,u,"activity.created",item.id);return item;
}),201);
post("/opportunities/:id/activities/:activity/complete",(req,u)=>transaction(async db=>{
 const deal=await visible(db,"opportunities",u,id(req),true),activity=uuid.parse(req.params.activity);
 const item=await one(db,"UPDATE activities SET completed_at=COALESCE(completed_at,now()) WHERE org_id=$1 AND opportunity_id=$2 AND id=$3 AND kind='task' RETURNING id,completed_at",[u.org_id,deal.id,activity]);
 if(!item)fail(404,"Task unavailable.");return item;
}));
get("/forecast",async(_req,u)=>{
 allow(u,managers);
 const records=await rows(pool,`SELECT o.stage,o.amount_cents::float AS amount_cents,o.close_date::text AS close_date,
  CASE WHEN o.closed_at IS NOT NULL THEN GREATEST(0,EXTRACT(EPOCH FROM (o.closed_at-o.created_at))/86400)::float END AS cycle_days
  FROM opportunities o JOIN members m ON m.id=o.owner_id WHERE o.org_id=$1 AND ${visibility("opportunities")} LIMIT 10001`,scope(u));
 if(records.length>10000)fail(409,"Forecast exceeds the review limit.");
 return analytics("/forecast",{records});
});
get("/audit",(_req,u)=>{allow(u,["admin"]);return rows(pool,"SELECT action,record_id,created_at FROM audit WHERE org_id=$1 ORDER BY id DESC LIMIT 100",[u.org_id]);});
get("/rules",(_req,u)=>{allow(u,managers);return rows(pool,"SELECT * FROM rules WHERE org_id=$1 ORDER BY subject LIMIT 100",[u.org_id]);});
post("/rules",(req,u)=>transaction(async db=>{
 allow(u,["admin"]);const v=z.object({stage,minimumCents:amount,subject:title,delayMinutes:z.number().int().min(0).max(43200)}).parse(req.body);
 const item=await one(db,"INSERT INTO rules(org_id,trigger_stage,minimum_cents,subject,delay_minutes) VALUES($1,$2,$3,$4,$5) RETURNING *",[u.org_id,v.stage,v.minimumCents,v.subject,v.delayMinutes]);await audit(db,u,"rule.created",item.id);return item;
}),201);
get("/jobs",(_req,u)=>{allow(u,["admin"]);return rows(pool,"SELECT id,run_at,attempts,done_at,error FROM jobs WHERE org_id=$1 ORDER BY run_at DESC LIMIT 100",[u.org_id]);});
post("/jobs/:id/retry",async(req,u)=>{
 allow(u,["admin"]);const item=await one(pool,"UPDATE jobs SET attempts=0,error=NULL,run_at=now() WHERE org_id=$1 AND id=$2 AND done_at IS NULL AND attempts>=5 RETURNING id",[u.org_id,id(req)]);if(!item)fail(404,"Failed job unavailable.");return item;
});
app.use((_req,res)=>res.status(404).json({error:"Endpoint unavailable."}));
app.use((error,req,res,_next)=>{
 if(error instanceof ZodError)return res.status(400).json({error:"Invalid input.",fields:error.issues.map(x=>x.path.join(".")),requestId:req.requestId});
 const status=error.status??(error.code==="23505"?409:500);
 if(status>=500)console.error(JSON.stringify({requestId:req.requestId,code:error.code??error.name}));
 res.status(status).json({error:error.status&&status<500?error.message:status===409?"A record already exists.":"Service could not finish the request.",requestId:req.requestId});
});
export {app};
if(process.env.NODE_ENV!=="test"){
 const server=app.listen(Number(process.env.API_PORT??43981),process.env.API_HOST??"127.0.0.1");
 for(const signal of ["SIGINT","SIGTERM"])process.once(signal,()=>server.close(()=>pool.end()));
}
