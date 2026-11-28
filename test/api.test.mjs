import assert from "node:assert/strict";
import {randomUUID,createHmac} from "node:crypto";
import {test,after} from "node:test";
import request from "supertest";
import {pool} from "../api/db.mjs";

process.env.NODE_ENV="test";
const {app}=await import("../api/server.mjs");
const {hashPassword}=await import("../api/auth.mjs");
const {deliver}=await import("../api/worker.mjs");
const root="/api/v1",password="crm-test-password";
const tenantIds=[];
async function tenant(){
 const {rows:[org]}=await pool.query("INSERT INTO orgs(name) VALUES('Synthetic QA') RETURNING id");
 tenantIds.push(org.id);return org.id;
}
async function actor(org,role,team){
 const email=randomUUID()+"@qa.example", hash=hashPassword(password);
 const {rows:[actor]}=await pool.query("INSERT INTO members(org_id,email,password_hash,role,team) VALUES($1,$2,$3,$4,$5) RETURNING id",[org,email,hash,role,team]);
 const agent=request.agent(app);await agent.post(root+"/auth/login").send({email,password}).expect(200);
 return {id:actor.id,agent};
}
after(async()=>{
 try{
  for(const org of tenantIds){
   await pool.query("DELETE FROM sessions WHERE account_id IN (SELECT id FROM members WHERE org_id=$1)",[org]);
   for(const table of ["inbound_events","jobs","rules","audit","activities","opportunity_team","leads","opportunities","affiliations","contacts","companies","members"])
    await pool.query("DELETE FROM "+table+" WHERE org_id=$1",[org]);
   await pool.query("DELETE FROM orgs WHERE id=$1",[org]);
  }
 }finally{await pool.end();}
});
test("CRM workflow enforces tenancy, relationships, replay, automation, and forecasting",async()=>{
 const org=await tenant(), other=await tenant();
 const rep=await actor(org,"sales","Growth"), buddy=await actor(org,"sales","Growth"), field=await actor(org,"sales","Field");
 const admin=await actor(org,"admin","Growth"), outsider=await actor(other,"admin","Growth");
 const support=await actor(org,"support","Growth");
 await outsider.agent.get(root+"/opportunities").expect(200,[]);
 await rep.agent.get(root+"/forecast").expect(403);
 await rep.agent.post(root+"/leads").send({name:"",email:"invalid"}).expect(400);
 const csvText="name,email,company,source\nDemo,PERSON@example.test,Sample,event\nDuplicate,person@example.test,Sample,event";
 const preview=(await rep.agent.post(root+"/imports").send({csvText}).expect(200)).body;
 assert.equal(preview.valid,1);assert.equal(preview.errors.length,1);
 const imported=await Promise.all([1,2].map(()=>rep.agent.post(root+"/imports").send({csvText,commit:true}).expect(200)));
 assert.equal(imported.reduce((sum,r)=>sum+r.body.inserted,0),1);
 const [lead]=(await rep.agent.get(root+"/leads").expect(200)).body;
 await field.agent.get(root+"/leads/"+lead.id).expect(404);
 await rep.agent.post(root+"/leads/"+lead.id+"/assign").send({ownerId:buddy.id}).expect(403);
 await admin.agent.post(root+"/leads/"+lead.id+"/assign").send({ownerId:outsider.id}).expect(404);
 await admin.agent.post(root+"/leads/"+lead.id+"/assign").send({ownerId:buddy.id}).expect(200);
 await rep.agent.get(root+"/leads/"+lead.id).expect(404);
 await admin.agent.post(root+"/leads/"+lead.id+"/assign").send({ownerId:rep.id}).expect(200);
 const convert=root+"/leads/"+lead.id+"/convert",payload={title:"Pilot",amountCents:50000,closeDate:"2027-01-15"};
 const replay=await Promise.all([1,2].map(()=>rep.agent.post(convert).send(payload).expect(200)));
 assert.equal(replay[0].body.id,replay[1].body.id);
 const deal=replay[0].body.id,path=root+"/opportunities/"+deal;
 await outsider.agent.get(path).expect(404);
 await buddy.agent.get(path).expect(404);
 await rep.agent.post(path+"/share").send({memberId:field.id}).expect(404);
 await rep.agent.post(path+"/share").send({memberId:buddy.id}).expect(200);
 await buddy.agent.get(path).expect(200);
 await rep.agent.post(path+"/share").send({memberId:support.id}).expect(200);
 const shared=await support.agent.get(path).expect(200);
 assert.equal(shared.body.amount_cents,undefined);
 assert.equal(shared.body.custom_fields,undefined);
 await support.agent.post(path+"/stage").send({next:"qualified"}).expect(403);
 await rep.agent.post(root+"/contacts").send({name:"Duplicate",email:"PERSON@example.test"}).expect(409);
 const company=(await rep.agent.get(root+"/companies").expect(200)).body[0];
 await outsider.agent.patch(root+"/companies/"+company.id).send({name:"Denied"}).expect(404);
 await admin.agent.patch(root+"/companies/"+company.id).send({name:"New company name"}).expect(200);
 assert.equal((await rep.agent.get(root+"/companies/"+company.id+"/contacts").expect(200)).body[0].name,"Demo");
 await rep.agent.post(path+"/stage").send({next:"won"}).expect(409);
 await admin.agent.post(root+"/rules").send({stage:"qualified",minimumCents:1,subject:"QA follow-up",delayMinutes:43200}).expect(201);
 await rep.agent.post(path+"/stage").send({next:"qualified"}).expect(200);
 const result=await pool.query("UPDATE jobs SET run_at=now(),attempts=5,error='Synthetic failure' WHERE org_id=$1 RETURNING id",[org]);
 const job=result.rows[0].id;
 await rep.agent.post(root+"/jobs/"+job+"/retry").send({}).expect(403);
 await pool.query("UPDATE jobs SET run_at=now()+interval '1 day' WHERE id=$1",[job]);
 assert.equal((await admin.agent.get(root+"/jobs").expect(200)).body[0].attempts,5);
 await admin.agent.post(root+"/jobs/"+job+"/retry").send({}).expect(200);
 await Promise.all([deliver(job),deliver(job)]);
 const timeline=await rep.agent.get(path+"/activities").expect(200);
 assert.equal(timeline.body.filter(e=>e.subject==="QA follow-up").length,1);
 const report=await admin.agent.get(root+"/forecast").expect(200);
 assert.equal(report.body.weighted_cents,17500);
 assert.ok((await admin.agent.get(root+"/audit").expect(200)).body.some(e=>e.action==="lead.converted"));
 const key="local-only-verification-secret-with-32-bytes";
 process.env.CRM_WEBHOOK_SECRET=key;
 const raw=JSON.stringify({eventId:randomUUID(),orgId:org,ownerId:rep.id,data:{opportunityId:deal,subject:"Synthetic inbound call"}});
 const now=Math.floor(Date.now()/1000),mac=createHmac("sha256",key).update(now+"."+raw).digest("hex");
 const call=header=>request(app).post(root+"/webhooks/call").type("json").set("X-CRM-Signature",header).send(raw);
 await call(now+"."+"0".repeat(64)).expect(401);
 const event=await call(now+"."+mac).expect(200);
 assert.deepEqual((await call(now+"."+mac).expect(200)).body,event.body);
 await rep.agent.post(root+"/auth/refresh").send({}).expect(200);
 await rep.agent.post(root+"/auth/logout").send({}).expect(204);
 await rep.agent.get(root+"/me").expect(401);
});
