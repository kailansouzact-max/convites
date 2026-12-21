import { neon } from '@neondatabase/serverless';
const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
export async function onRequest({request,env}){
 try {
 const url=new URL(request.url), action=url.searchParams.get('action'), token=url.searchParams.get('id');
 const sql=neon(env.DATABASE_URL);
 if(action==='health') {await sql`SELECT 1`;return reply({ok:true});}
 if(action==='online'){const [s]=await sql`SELECT video_url FROM wedding_settings WHERE id=1`;return reply(s);}
 if(action==='admin'){
 if(!env.ADMIN_PASSWORD || request.headers.get('Authorization')!=='Bearer '+env.ADMIN_PASSWORD)return reply({error:'Acesso negado'},401);
 if(request.method==='GET')return reply(await sql`SELECT i.*,r.submitted_at,coalesce((SELECT json_agg(json_build_object('id',g.id,'name',g.name,'attending',a.attending) ORDER BY g.name) FROM wedding_guests g LEFT JOIN wedding_rsvp_answers a ON a.guest_id=g.id WHERE g.invite_id=i.id),'[]') guests FROM wedding_invites i LEFT JOIN wedding_rsvp r ON r.invite_id=i.id ORDER BY i.label`);
 if(request.method==='POST'){const b=await request.json();if(typeof b.label!=='string'||!['festa','cerimonia'].includes(b.modality)||!Array.isArray(b.names)||!b.names.length||b.names.some(n=>typeof n!=='string'||!n.trim()))return reply({error:'Dados inválidos'},400);
 const [i]=await sql`WITH i AS (INSERT INTO wedding_invites(label,modality) VALUES (${b.label},${b.modality}) RETURNING *) , g AS (INSERT INTO wedding_guests(invite_id,name) SELECT i.id,n FROM i CROSS JOIN unnest(${b.names}::text[]) n) SELECT * FROM i`;return reply(i,201);}
 return reply({error:'Método inválido'},405);
 }
 if(!token||! /^[0-9a-f-]{36}$/i.test(token))return reply({error:'Convite inválido'},404);
 const [i]=await sql`SELECT i.id,i.label,i.modality,r.submitted_at,s.deadline,now()<s.deadline AS open FROM wedding_invites i CROSS JOIN wedding_settings s LEFT JOIN wedding_rsvp r ON r.invite_id=i.id WHERE i.token=${token}::uuid AND s.id=1`;
 if(!i)return reply({error:'Convite não encontrado'},404);
 const guests=await sql`SELECT g.id,g.name,a.attending FROM wedding_guests g LEFT JOIN wedding_rsvp_answers a ON a.guest_id=g.id WHERE g.invite_id=${i.id} ORDER BY g.name`;
 if(request.method==='GET')return reply({...i,guests});
 if(request.method!=='POST')return reply({error:'Método inválido'},405);
 if(i.submitted_at||!i.open)return reply({error:'Confirmação já registrada ou prazo encerrado'},409);
 const b=await request.json();if(!Array.isArray(b.answers)||b.answers.length!==guests.length||guests.some(g=>b.answers.filter(a=>a.id===g.id&&typeof a.attending==='boolean').length!==1))return reply({error:'Responda todos os convidados'},400);
 const result=await sql`WITH r AS (INSERT INTO wedding_rsvp(invite_id) SELECT ${i.id}::uuid WHERE now()<(SELECT deadline FROM wedding_settings WHERE id=1) ON CONFLICT DO NOTHING RETURNING invite_id), a AS (INSERT INTO wedding_rsvp_answers(invite_id,guest_id,attending) SELECT r.invite_id,x.id,x.attending FROM r CROSS JOIN jsonb_to_recordset(${JSON.stringify(b.answers)}::jsonb) AS x(id uuid,attending boolean) RETURNING guest_id) SELECT count(*)::int AS saved FROM a`;
 return result[0].saved?reply({ok:true}):reply({error:'Confirmação já registrada ou prazo encerrado'},409);
 }catch(e){return reply({error:'Não foi possível concluir a operação'},500);}
}