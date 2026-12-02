import {hashPassword} from "../api/auth.mjs";
import {one,pool,transaction} from "../api/db.mjs";
const members = [["sales","Growth","sales"],["sales","Growth","partner"],["manager","Growth","manager"],["marketing","Growth","marketing"],["support","Growth","support"],["admin","Growth","admin"],["sales","Field","field"]];
const passwords=process.env.ACCOUNT_PASSWORDS?JSON.parse(process.env.ACCOUNT_PASSWORDS):Object.fromEntries(members.map(([, ,name])=>[name,process.env.DEMO_PASSWORD]));
const publicSignup=process.env.PUBLIC_SIGNUP==="true";
const minimum=publicSignup?16:10;
if(members.some(([, ,name])=>typeof passwords[name]!=="string"||passwords[name].length<minimum||passwords[name].length>128))throw new Error("Supply a valid password for each assigned account.");
if(publicSignup&&new Set(members.map(([, ,name])=>passwords[name])).size!==members.length)throw new Error("Public deployments require different passwords for assigned accounts.");
try {
 await transaction(async db=>{
  const org="00e8b21e-1101-46a6-a743-06ec8dacac4f";
  await db.query("INSERT INTO orgs(id,name) VALUES($1,'Northstar Studio') ON CONFLICT DO NOTHING",[org]);
  for(const [role,team,local] of members)
    await db.query("INSERT INTO members(org_id,team,email,password_hash,role) VALUES($1,$2,$3,$4,$5) ON CONFLICT(email) DO NOTHING",[org,team,local+"@clientsphere.test",hashPassword(passwords[local]),role]);
  const owner=await one(db,"SELECT id FROM members WHERE email='sales@clientsphere.test'");
  const marker=await one(db,"SELECT 1 FROM companies WHERE org_id=$1 AND name='Sable & Co.'",[org]);if(marker)return;
  const company=await one(db,"INSERT INTO companies(org_id,name,domain) VALUES($1,'Sable & Co.','sable.example') RETURNING id",[org]);
  const contact=await one(db,"INSERT INTO contacts(org_id,owner_id,name,email) VALUES($1,$2,'Maya Chen','maya@sable.example') RETURNING id",[org,owner.id]);
  await db.query("INSERT INTO affiliations VALUES($1,$2,$3,'Operations lead')",[org,contact.id,company.id]);
  for(const [title,stage,cents,days] of [["Meridian onboarding","new",1800000,18],["Sable annual renewal","qualified",4200000,22],["Juniper pilot","proposal",2850000,12],["Atlas workshop","won",1200000,5],["Harbor discovery","lost",750000,4]]){
    const deal=await one(db,"INSERT INTO opportunities(org_id,owner_id,company_id,contact_id,title,amount_cents,stage,close_date,closed_at) VALUES($1,$2,$3,$4,$5,$6,$7,current_date+$8::int,CASE WHEN $7 IN ('won','lost') THEN now() END) RETURNING id",[org,owner.id,company.id,contact.id,title,cents,stage,days]);
    await db.query("INSERT INTO activities(org_id,opportunity_id,author_id,kind,subject) VALUES($1,$2,$3,'note','Discovery notes captured')",[org,deal.id,owner.id]);
  }
  for(const [name,address,company,source,score] of [["Samira Patel","samira@kiln.example","Kiln Studio","referral",80],["Jordan Rivera","jordan@drift.example","Drift Lab","event",58],["Avery Morgan","avery@beacon.example","Beacon Partners","website",52]])
    await db.query("INSERT INTO leads(org_id,owner_id,name,email,company,source,score) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING",[org,owner.id,name,address,company,source,score]);
  await db.query("INSERT INTO rules(org_id,trigger_stage,minimum_cents,subject,delay_minutes) VALUES($1,'qualified',1000,'Send qualification follow-up',0)",[org]);
 });
} finally {await pool.end();}
