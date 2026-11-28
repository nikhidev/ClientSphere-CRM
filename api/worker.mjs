import {Queue,Worker} from "bullmq";
import {pool,one,rows,transaction} from "./db.mjs";
const connection={host:process.env.REDIS_HOST??"127.0.0.1",port:Number(process.env.REDIS_PORT??6379),maxRetriesPerRequest:null};
export async function deliver(id){
  return transaction(async db=>{
    const job=await one(db,`SELECT j.*,r.subject,o.owner_id FROM jobs j JOIN rules r ON r.id=j.rule_id AND r.org_id=j.org_id
      JOIN opportunities o ON o.id=j.opportunity_id AND o.org_id=j.org_id WHERE j.id=$1 AND j.done_at IS NULL AND j.run_at<=now() FOR UPDATE OF j`,[id]);
    if(!job||job.attempts>=5)return;
    await db.query("INSERT INTO activities(org_id,opportunity_id,author_id,kind,subject,external_key) VALUES($1,$2,$3,'task',$4,$5) ON CONFLICT DO NOTHING",[job.org_id,job.opportunity_id,job.owner_id,job.subject,"automation:"+id]);
    await db.query("UPDATE jobs SET done_at=now(),attempts=attempts+1,error=NULL WHERE id=$1",[id]);
  });
}
async function processJob(id){
  try{await deliver(id);}catch(error){
    await pool.query("UPDATE jobs SET attempts=attempts+1,error='Automation delivery failed',run_at=now()+(power(2,attempts)*5)*interval '1 second' WHERE id=$1 AND done_at IS NULL",[id]);
    throw error;
  }
}
if(process.env.NODE_ENV!=="test"){
  const local=process.env.LOCAL_WORKER==="true";
  const queue=local?null:new Queue("clientsphere-automation",{connection});
  const worker=local?null:new Worker("clientsphere-automation",job=>processJob(job.data.id),{connection});
  worker?.on("error",error=>console.error("Worker:",error.name));
  queue?.on("error",error=>console.error("Queue:",error.name));
  let busy=false;
  const timer=setInterval(async()=>{
    if(busy)return;busy=true;
    try{
      const pending=await rows(pool,"SELECT id FROM jobs WHERE done_at IS NULL AND attempts<5 AND run_at<=now() ORDER BY run_at LIMIT 30");
      for(const {id} of pending){
        if(queue)await queue.add("follow-up",{id},{jobId:id,removeOnComplete:true,removeOnFail:true});
        else await processJob(id);
      }
    }catch(error){console.error("Automation tick:",error.name);}finally{busy=false;}
  },1500);
  for(const signal of ["SIGINT","SIGTERM"])process.once(signal,async()=>{clearInterval(timer);await worker?.close();await queue?.close();await pool.end();});
}
