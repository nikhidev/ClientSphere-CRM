"use client";

import {useState,type FormEvent,type ReactNode} from "react";
import {QueryClient,QueryClientProvider,useQuery,useQueryClient} from "@tanstack/react-query";

const stages=["new","qualified","proposal","won","lost"] as const;
type Stage=typeof stages[number];
const stageNames:Record<Stage,string>={new:"New",qualified:"Qualified",proposal:"Proposal",won:"Won",lost:"Lost"};
const nextStages:Record<Stage,Stage[]>={new:["qualified","lost"],qualified:["proposal","lost"],proposal:["won","lost"],won:[],lost:[]};
type User={id:string;email:string;role:string;team:string};
type Deal={id:string;title:string;stage:Stage;amount_cents?:string;close_date:string;owner_email?:string;company_id?:string;contact_id?:string};
type Lead={id:string;name:string;email:string;company:string;source:string;score:number;status:string};
type Contact={id:string;name:string;email:string;title?:string};
type Company={id:string;name:string;domain?:string};
type Activity={id:string;subject:string;kind:string;due_at?:string;completed_at?:string;created_at:string};
type Forecast={weighted_cents:number;won_cents:number;conversion:number;velocity_cents_per_day:number|null;forecast_months:Record<string,number>};
type Member={id:string;email:string};
type ImportReport={valid:number;duplicates:string[];errors:{row:number;reason:string}[];inserted:number};
type Mutation=(path:string,body:object,message?:string,method?:string)=>Promise<boolean>;
const dollars=new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:0});
const money=(cents:number|string)=>dollars.format(Number(cents)/100);
const value=(form:FormData,key:string)=>String(form.get(key)??"");
const today=()=>new Date().toISOString().slice(0,10);
let refreshing:Promise<Response>|null=null;
async function request<T>(path:string,body?:object,method="POST",retry=true):Promise<T>{
  const response=await fetch("/api/v1"+path,body===undefined?{}:{method,headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  if(response.status===401&&retry&&!path.startsWith("/auth/")){
    refreshing??=fetch("/api/v1/auth/refresh",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"}).finally(()=>{refreshing=null;});
    if((await refreshing).ok)return request<T>(path,body,method,false);
  }
  if(response.status===204)return undefined as T;
  const result=await response.json();
  if(!response.ok)throw new Error(result.error??"Request failed.");
  return result;
}
function useData<T>(path:string,enabled=true){return useQuery({queryKey:[path],queryFn:()=>request<T>(path),enabled,retry:false});}
function Field({name,label,type="text",initial,optional=false}:{name:string;label:string;type?:string;initial?:string;optional?:boolean}){
  return <label>{label}<input name={name} type={type} required={!optional} defaultValue={initial} min={type==="number"?0:undefined} step={type==="number"?".01":undefined}/></label>;
}
function Panel({title,children}:{title:string;children:ReactNode}){return <section className="panel" aria-label={title}><h2>{title}</h2>{children}</section>;}
function Select({name,label,options,initial,optional=false}:{name:string;label:string;options:[string,string][];initial?:string;optional?:boolean}){
  return <label>{label}<select name={name} defaultValue={initial??""} required={!optional}><option value="">{optional?"None":"Choose…"}</option>{options.map(([id,text])=><option key={id} value={id}>{text}</option>)}</select></label>;
}
function formAction(action:Mutation,path:string,build:(form:FormData)=>object,message?:string,method?:string){
  return (event:FormEvent<HTMLFormElement>)=>{event.preventDefault();const form=event.currentTarget;void action(path,build(new FormData(form)),message,method).then(ok=>{if(ok&&method!=="PATCH")form.reset();});};
}
const pipelineInput=(f:FormData)=>({title:value(f,"title"),amountCents:Math.round(Number(value(f,"amount"))*100),closeDate:value(f,"date"),companyId:value(f,"company")||undefined,contactId:value(f,"contact")||undefined});
function DealFields({deal,companies=[],contacts=[]}:{deal?:Deal;companies?:Company[];contacts?:Contact[]}){
  return <><Field name="title" label="Opportunity name" initial={deal?.title}/><div className="grid"><Field name="amount" label="Value in USD" type="number" initial={deal?String(Number(deal.amount_cents)/100):undefined}/><Field name="date" label="Expected close date" type="date" initial={deal?.close_date?.slice(0,10)??today()}/></div>
    {(companies.length>0||contacts.length>0)&&<div className="grid"><Select name="company" label="Company" options={companies.map(c=>[c.id,c.name])} initial={deal?.company_id} optional/><Select name="contact" label="Contact" options={contacts.map(c=>[c.id,c.name])} initial={deal?.contact_id} optional/></div>}</>;
}
function Portal(){
 const query=useQueryClient();
 const [tab,setTab]=useState("Pipeline"),[selected,setSelected]=useState<string|null>(null),[status,setStatus]=useState(""),[busy,setBusy]=useState(false),[search,setSearch]=useState(""),[adding,setAdding]=useState(false);
 const [creating,setCreating]=useState(false);
 const registration=useData<{registrationEnabled:boolean}>("/auth/config");
 const session=useData<User>("/me"),account=session.data;
 const sales=!!account&&["sales","manager","admin"].includes(account.role);
 const write=sales||account?.role==="marketing";
 const manager=account?.role==="manager"||account?.role==="admin";
 const admin=account?.role==="admin";
 const deals=useData<Deal[]>("/opportunities",!!account);
 const users=useData<Member[]>("/members",sales&&(tab==="Leads"||!!selected));
 const contacts=useData<Contact[]>("/contacts",!!account&&(tab==="Contacts"||tab==="Companies"||adding||!!selected));
 const companies=useData<Company[]>("/companies",!!account&&(tab==="Companies"||adding||!!selected));
 const forecast=useData<Forecast>("/forecast",manager);
 const action:Mutation=async(path,data,success="Saved.",method="POST")=>{
   setStatus("");setBusy(true);
   try{
    const result=await request<User>(path,data,method);
    if(path==="/auth/login"||path==="/auth/register"){query.clear();query.setQueryData(["/me"],result);await query.invalidateQueries();}
    else if(path==="/auth/logout"){setSelected(null);setTab("Pipeline");query.clear();query.setQueryData(["/me"],null);}
    else await query.invalidateQueries();
    setStatus(success);return true;
   }catch(error){setStatus((error as Error).message);return false;}finally{setBusy(false);}
 };
 if(session.isPending)return <main><p>Loading ClientSphere…</p></main>;
 if(!account)return <main className="login"><div className="brand"><span className="mark">C</span>ClientSphere</div><div className="panel"><h1>Sign in</h1><p className="muted">Open your sales workspace.</p>{status&&<p className="status" role="status">{status}</p>}
 <form key={String(creating)} onSubmit={formAction(action,creating?"/auth/register":"/auth/login",f=>({email:value(f,"email"),password:value(f,"password")}),"")}><Field name="email" label="Email address" type="email"/><Field name="password" label="Password" type="password"/>{creating&&<p>Use a password with at least 12 characters.</p>}<button className="primary" disabled={busy}>{creating?"Create account":"Sign in"}</button>{registration.data?.registrationEnabled&&<button type="button" disabled={busy} onClick={()=>{setCreating(!creating);setStatus("");}}>{creating?"Back to sign in":"Create an account"}</button>}</form></div></main>;
 const routes:[string,string][]=[["Pipeline","▥"],["Leads","◉"],["Contacts","◎"],["Companies","▦"],...(write?[["Imports","⇧"] as [string,string]]:[]),...(manager?[["Forecast","↗"] as [string,string],["Automation","◇"] as [string,string]]:[])];
 const records=(deals.data??[]).filter(d=>d.title.toLowerCase().includes(search.toLowerCase()));
 return <div className="shell">
  <aside><div className="brand"><span className="mark">C</span>ClientSphere</div><small>WORKSPACE</small><nav aria-label="Workspace">{routes.map(([name,icon])=><button key={name} aria-current={tab===name?"page":undefined} onClick={()=>{setTab(name);setSelected(null);setAdding(false);setSearch("");setStatus("");}}><span className="nav-icon" aria-hidden="true">{icon}</span>{name}</button>)}</nav><div className="profile"><strong>{account.team||"Sales workspace"}</strong><p>{account.email}</p></div></aside>
  <div><header><strong>{account.team||"Sales workspace"}</strong><div className="row"><span className="pill">{account.role}</span><button className="secondary" disabled={busy} onClick={()=>void action("/auth/logout",{},"Signed out.")}>Sign out</button></div></header>
  <main><div className="toolbar"><div><h1>{tab==="Pipeline"?"Sales pipeline":tab}</h1><p className="muted">{tab==="Pipeline"?"Track opportunities from first contact to close.":tab==="Imports"?"Validate and import lead lists.":""}</p></div>
  {tab==="Pipeline"&&sales&&<button className="primary" onClick={()=>setAdding(!adding)}>{adding?"Cancel":"New opportunity"}</button>}</div>
  {status&&<p className="status" role="status">{status}</p>}
  {tab==="Pipeline"&&<div className="stack">
    <div className="metrics"><Metric name="Open opportunities" result={String(records.filter(d=>!["won","lost"].includes(d.stage)).length)}/>{sales&&<><Metric name="Open value" result={money(records.filter(d=>!["won","lost"].includes(d.stage)).reduce((s,d)=>s+Number(d.amount_cents??0),0))}/><Metric name="Won value" result={money(records.filter(d=>d.stage==="won").reduce((s,d)=>s+Number(d.amount_cents??0),0))}/></>}{forecast.data&&<Metric name="Weighted forecast" result={money(forecast.data.weighted_cents)}/>}</div>
    {adding&&<Panel title="New opportunity"><form onSubmit={formAction(action,"/opportunities",pipelineInput)}><DealFields companies={companies.data} contacts={contacts.data}/><button className="primary" disabled={busy}>Create opportunity</button></form></Panel>}
    <label>Search opportunities<input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search by opportunity name"/></label>
    {deals.isPending&&<p>Loading pipeline…</p>}{deals.isError&&<p role="alert">{deals.error.message}</p>}
    <div className="board" aria-label="Pipeline board">{stages.map(stage=><section className="lane" key={stage}><h2 className="lane-head">{stageNames[stage]}<span>{records.filter(d=>d.stage===stage).length}</span></h2>
      {records.filter(d=>d.stage===stage).map(deal=><button className="deal" key={deal.id} onClick={()=>setSelected(deal.id)}><h3>{deal.title}</h3><p className="muted">{deal.close_date.slice(0,10)}</p>{deal.amount_cents!==undefined&&<strong>{money(deal.amount_cents)}</strong>}</button>)}
    </section>)}</div>
    {selected&&<Detail key={selected} id={selected} action={action} busy={busy} sales={sales} members={users.data??[]} companies={companies.data??[]} contacts={contacts.data??[]} close={()=>setSelected(null)}/>}
  </div>}
  {tab==="Leads"&&<Leads write={write} sales={sales} manager={manager} action={action} busy={busy} members={users.data??[]}/>}
  {tab==="Contacts"&&<div className="stack">{write&&<Panel title="New contact"><form onSubmit={formAction(action,"/contacts",f=>({name:value(f,"name"),email:value(f,"email")}))}><div className="grid"><Field name="name" label="Name"/><Field name="email" label="Email" type="email"/></div><button className="primary" disabled={busy}>Add contact</button></form></Panel>}<Panel title="Contact directory"><div className="grid">{(contacts.data??[]).map(c=><div className="deal" key={c.id}><h3>{c.name}</h3><p>{c.email}</p>{write&&<details><summary>Edit contact</summary><form onSubmit={formAction(action,"/contacts/"+c.id,f=>({name:value(f,"name"),email:value(f,"email")}),"Contact updated.","PATCH")}><Field name="name" label="Name" initial={c.name}/><Field name="email" label="Email" type="email" initial={c.email}/><button className="small" disabled={busy}>Save contact</button></form></details>}</div>)}</div>{!contacts.data?.length&&<p className="muted">No visible contacts.</p>}</Panel></div>}
  {tab==="Companies"&&<Companies data={companies.data??[]} contacts={contacts.data??[]} action={action} busy={busy} write={write} manager={manager}/>}
  {tab==="Imports"&&write&&<Imports/>}
  {tab==="Forecast"&&manager&&<div className="stack">{forecast.isError&&<p role="alert">{forecast.error.message}</p>}{forecast.data&&<><div className="metrics"><Metric name="Weighted pipeline" result={money(forecast.data.weighted_cents)}/><Metric name="Closed won" result={money(forecast.data.won_cents)}/><Metric name="Win rate" result={Math.round(forecast.data.conversion*100)+"%"}/><Metric name="Sales velocity" result={forecast.data.velocity_cents_per_day===null?"Insufficient history":money(forecast.data.velocity_cents_per_day)+"/day"}/></div><Panel title="Monthly forecast">{Object.entries(forecast.data.forecast_months).map(([month,cents])=><div className="row timeline" key={month}><span>{month}</span><strong>{money(cents)}</strong></div>)}</Panel></>}</div>}
  {tab==="Automation"&&manager&&<Automation admin={admin} action={action} busy={busy}/>}
  </main></div></div>;
}
function Metric({name,result}:{name:string;result:string}){return <div className="metric"><span>{name}</span><strong>{result}</strong></div>;}
function Detail({id,action,busy,sales,members,companies,contacts,close}:{id:string;action:Mutation;busy:boolean;sales:boolean;members:Member[];companies:Company[];contacts:Contact[];close:()=>void}){
 const path="/opportunities/"+id;
 const deal=useData<Deal>(path),timeline=useData<Activity[]>(path+"/activities");
 if(deal.isError)return <p role="alert">{deal.error.message}</p>;
 if(!deal.data)return <p>Loading opportunity…</p>;
 const item=deal.data;
 return <Panel title={item.title}><div className="row"><p>{item.amount_cents!==undefined&&<><strong>{money(item.amount_cents)}</strong> · </>}{stageNames[item.stage]} · {item.close_date.slice(0,10)}</p><button className="secondary" onClick={close}>Close details</button></div>
  <div className="stack">
  {sales&&nextStages[item.stage].length>0&&<div className="row">{nextStages[item.stage].map(stage=><button className="small" disabled={busy} key={stage} onClick={()=>void action(path+"/stage",{next:stage},"Stage updated.")}>Move to {stageNames[stage]}</button>)}</div>}
  {sales&&!["won","lost"].includes(item.stage)&&<details><summary>Edit opportunity</summary><form key={JSON.stringify(item)} onSubmit={formAction(action,path,pipelineInput,"Opportunity updated.","PATCH")}><DealFields deal={item} companies={companies} contacts={contacts}/><button className="primary" disabled={busy}>Save opportunity</button></form></details>}
  {sales&&members.length>0&&<details><summary>Share with a teammate</summary><form onSubmit={formAction(action,path+"/share",f=>({memberId:value(f,"member")}))}><Select name="member" label="Team member" options={members.map(m=>[m.id,m.email])}/><button className="small" disabled={busy}>Share</button></form></details>}
  <section><h2>Activity timeline</h2>{timeline.isError&&<p role="alert">{timeline.error.message}</p>}{(timeline.data??[]).map(a=><div className="timeline row" key={a.id}><div><strong>{a.subject}</strong><p className="muted">{a.kind} · {a.due_at?("Due "+new Date(a.due_at).toLocaleString()):new Date(a.created_at).toLocaleDateString()}</p></div>{a.kind==="task"&&(a.completed_at?<span className="pill">Complete</span>:<button className="small" disabled={busy} onClick={()=>void action(path+"/activities/"+a.id+"/complete",{})}>Complete task</button>)}</div>)}</section>
  <form onSubmit={formAction(action,path+"/activities",f=>({kind:value(f,"kind"),subject:value(f,"subject"),dueAt:value(f,"due")?new Date(value(f,"due")).toISOString():undefined}),"Activity added.")}><div className="grid"><Select name="kind" label="Activity type" options={["task","call","email","note","meeting"].map(x=>[x,x])}/><Field name="subject" label="Subject"/><Field name="due" label="Due date" type="datetime-local" optional/></div><button className="primary" disabled={busy}>Log activity</button></form></div></Panel>;
}
function Leads({write,sales,manager,action,busy,members}:{write:boolean;sales:boolean;manager:boolean;action:Mutation;busy:boolean;members:Member[]}){
 const data=useData<Lead[]>("/leads"),[selected,setSelected]=useState("");
 const active=data.data?.find(l=>l.id===selected);
 return <div className="stack">{write&&<Panel title="New lead"><form onSubmit={formAction(action,"/leads",f=>({name:value(f,"name"),email:value(f,"email"),company:value(f,"company"),source:value(f,"source")||"manual"}))}><div className="grid"><Field name="name" label="Name"/><Field name="email" label="Email" type="email"/><Field name="company" label="Company"/><Field name="source" label="Source" optional/></div><button className="primary" disabled={busy}>Add lead</button></form></Panel>}
 <Panel title="Lead directory"><div className="table"><table><thead><tr>{["Name","Company","Source","Score","Status"].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{(data.data??[]).map(l=><tr key={l.id}><td><button className="link" onClick={()=>setSelected(l.id)}>{l.name}</button><p>{l.email}</p></td><td>{l.company}</td><td>{l.source}</td><td>{l.score}</td><td>{l.status}</td></tr>)}</tbody></table></div>{data.isError&&<p role="alert">{data.error.message}</p>}</Panel>
 {active&&<Panel title={active.name}><div className="stack"><p>{active.email} · {active.company}</p>{write&&active.status==="open"&&<form key={active.id} onSubmit={formAction(action,"/leads/"+selected,f=>({name:value(f,"name"),email:value(f,"email")}),"Lead updated.","PATCH")}><div className="grid"><Field name="name" label="Name" initial={active.name}/><Field name="email" label="Email" initial={active.email} type="email"/></div><div className="row"><button className="small" disabled={busy}>Save lead</button><button type="button" className="secondary" disabled={busy} onClick={()=>void action("/leads/"+selected+"/archive",{})}>Archive lead</button></div></form>}
 {sales&&active.status==="open"&&<form onSubmit={formAction(action,"/leads/"+selected+"/convert",pipelineInput,"Lead converted. Open Pipeline to see the opportunity.")}><DealFields/><button className="primary" disabled={busy}>Convert to opportunity</button></form>}
 {manager&&active.status==="open"&&<form onSubmit={formAction(action,"/leads/"+selected+"/assign",f=>({ownerId:value(f,"owner")}))}><Select name="owner" label="Lead owner" options={members.map(m=>[m.id,m.email])}/><button className="small" disabled={busy}>Assign lead</button></form>}</div></Panel>}
 </div>;
}
function Companies({data,contacts,action,busy,write,manager}:{data:Company[];contacts:Contact[];action:Mutation;busy:boolean;write:boolean;manager:boolean}){
 const [company,setCompany]=useState<Company|null>(null),links=useData<Contact[]>("/companies/"+company?.id+"/contacts",!!company);
 return <div className="stack">{write&&<Panel title="New company"><form onSubmit={formAction(action,"/companies",f=>({name:value(f,"name"),domain:value(f,"domain")||undefined}))}><div className="grid"><Field name="name" label="Company name"/><Field name="domain" label="Domain" optional/></div><button className="primary" disabled={busy}>Add company</button></form></Panel>}
 <div className="grid">{data.map(c=><button className="deal" key={c.id} onClick={()=>setCompany(c)}><h3>{c.name}</h3><p>{c.domain}</p></button>)}</div>
 {company&&<Panel title={data.find(item=>item.id===company.id)?.name??company.name}>{manager&&<details><summary>Edit company</summary><form onSubmit={formAction(action,"/companies/"+company.id,f=>({name:value(f,"name"),domain:value(f,"domain")||undefined}),"Company updated.","PATCH")}><Field name="name" label="Company name" initial={company.name}/><Field name="domain" label="Domain" initial={company.domain??""} optional/><button className="small" disabled={busy}>Save company</button></form></details>}<h3>Company relationships</h3>{(links.data??[]).map(c=><p className="timeline" key={c.id}>{c.name} · {c.title}</p>)}{write&&<form onSubmit={formAction(action,"/companies/"+company.id+"/contacts",f=>({contactId:value(f,"contact"),title:value(f,"title")}))}><Select name="contact" label="Contact" options={contacts.map(c=>[c.id,c.name])}/><Field name="title" label="Relationship title"/><button className="small" disabled={busy}>Link contact</button></form>}</Panel>}</div>;
}
function Imports(){
 const query=useQueryClient();
 const [csv,setCsv]=useState("name,email,company,source\n"),[report,setReport]=useState<ImportReport|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
 async function review(commit:boolean){setBusy(true);setError("");try{setReport(await request<ImportReport>("/imports",{csvText:csv,commit}));if(commit)await query.invalidateQueries();}catch(problem){setError((problem as Error).message);}finally{setBusy(false);}}
 return <div className="stack"><Panel title="Import leads"><form onSubmit={event=>{event.preventDefault();void review(false);}}><label>CSV content<textarea value={csv} onChange={e=>{setCsv(e.target.value);setReport(null);}} maxLength={100000} required/></label><label>Or choose a CSV file<input type="file" accept=".csv,text/csv" onChange={async e=>{const file=e.currentTarget.files?.[0];if(file&&file.size<=100000){setCsv(await file.text());setReport(null);setError("");}else if(file)setError("CSV files must be under 100 KB.");}}/></label><button className="primary" disabled={busy}>Preview import</button></form></Panel>
 {error&&<p role="alert">{error}</p>}{report&&<Panel title="Validation report"><p>{report.valid} eligible · {report.duplicates.length} existing duplicates · {report.errors.length} invalid rows · {report.inserted} inserted</p>{report.errors.map((e,i)=><p key={i}>Row {e.row} · {e.reason}</p>)}{report.valid>0&&report.inserted===0&&<button className="primary" disabled={busy} onClick={()=>void review(true)}>Import eligible leads</button>}</Panel>}</div>;
}
function Automation({admin,action,busy}:{admin:boolean;action:Mutation;busy:boolean}){
 const rules=useData<{id:string;subject:string;trigger_stage:Stage;delay_minutes:number}[]>("/rules"),jobs=useData<{id:string;attempts:number;done_at:string|null;error:string|null}[]>("/jobs",admin),audit=useData<{action:string;record_id:string;created_at:string}[]>("/audit",admin);
 return <div className="stack"><Panel title="Follow-up rules">{(rules.data??[]).map(rule=><p className="timeline" key={rule.id}>{rule.subject} · {stageNames[rule.trigger_stage]} · {rule.delay_minutes} min</p>)}{admin&&<form onSubmit={formAction(action,"/rules",f=>({stage:value(f,"stage"),subject:value(f,"subject"),minimumCents:Math.round(Number(value(f,"minimum"))*100),delayMinutes:Number(value(f,"delay"))}))}><div className="grid"><Select name="stage" label="Trigger stage" options={stages.map(s=>[s,stageNames[s]])}/><Field name="subject" label="Task subject"/><Field name="minimum" label="Minimum value in USD" type="number"/><Field name="delay" label="Delay in minutes" type="number"/></div><button className="primary" disabled={busy}>Create rule</button></form>}</Panel>
 {admin&&<><Panel title="Execution history">{(jobs.data??[]).map(job=><div className="row timeline" key={job.id}><span>{job.done_at?"Completed":job.error??"Scheduled"} · {job.attempts} attempts</span>{!job.done_at&&job.attempts>=5&&<button className="small" disabled={busy} onClick={()=>void action("/jobs/"+job.id+"/retry",{})}>Retry</button>}</div>)}</Panel><Panel title="Audit activity">{(audit.data??[]).map((a,i)=><p className="timeline" key={i}>{a.action} · {new Date(a.created_at).toLocaleString()}</p>)}</Panel></>}</div>;
}
export default function Page(){const [client]=useState(()=>new QueryClient({defaultOptions:{queries:{staleTime:5000}}}));return <QueryClientProvider client={client}><Portal/></QueryClientProvider>;}
