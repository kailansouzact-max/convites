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
 if(request.method==='PATCH'){
 const b=await request.json();
 if(b.operation==='settings'){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(b.deadline))return reply({error:'Data inválida'},400);
 if(b.video_url){let u=new URL(b.video_url);if(u.protocol!=='https:')return reply({error:'Use HTTPS'},400);}
 await sql`UPDATE wedding_settings SET deadline=(${b.deadline}::date+1)::timestamp AT TIME ZONE 'America/Bahia',video_url=${b.video_url||null} WHERE id=1`;return reply({ok:true});}
 if(b.operation==='sent'){if(typeof b.sent!=='boolean')return reply({error:'Dados inválidos'},400);await sql`UPDATE wedding_invites SET sent=${b.sent} WHERE id=${b.id}::uuid`;return reply({ok:true});}
 if(b.operation==='reset'){
 if(typeof b.id!=='string'||! /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(b.id)||b.confirm!==true)return reply({error:'Confirmação necessária'},400);
 const result=await sql.transaction([sql`SELECT id FROM wedding_invites WHERE id=${b.id}::uuid FOR UPDATE`,sql`DELETE FROM wedding_rsvp_answers WHERE invite_id=${b.id}::uuid`,sql`DELETE FROM wedding_rsvp WHERE invite_id=${b.id}::uuid RETURNING invite_id`,sql`INSERT INTO wedding_audit_log(invite_id,action) SELECT id,'admin_reset' FROM wedding_invites WHERE id=${b.id}::uuid`]);return result[0].length?reply({ok:true}):reply({error:'Convite não encontrado'},404);}
 if(b.operation==='correct'){
 const guests=await sql`SELECT id FROM wedding_guests WHERE invite_id=${b.id}::uuid`;
 if(!guests.length||!Array.isArray(b.answers)||b.answers.length!==guests.length||guests.some(g=>b.answers.filter(a=>a.id===g.id&&typeof a.attending==='boolean').length!==1))return reply({error:'Responda todos os convidados'},400);
 await sql.transaction([sql`INSERT INTO wedding_rsvp(invite_id) VALUES (${b.id}::uuid) ON CONFLICT(invite_id) DO UPDATE SET submitted_at=now()`,sql`INSERT INTO wedding_rsvp_answers(invite_id,guest_id,attending) SELECT ${b.id}::uuid,x.id,x.attending FROM jsonb_to_recordset(${JSON.stringify(b.answers)}::jsonb) AS x(id uuid,attending boolean) ON CONFLICT(invite_id,guest_id) DO UPDATE SET attending=excluded.attending`,sql`INSERT INTO wedding_audit_log(invite_id,action) VALUES (${b.id}::uuid,'admin_correct')`]);return reply({ok:true});}
 if(b.operation==='rename'){if(typeof b.label!=='string'||!b.label.trim()||!Array.isArray(b.guests))return reply({error:'Dados inválidos'},400);const g=await sql`SELECT id FROM wedding_guests WHERE invite_id=${b.id}::uuid`;if(g.length!==b.guests.length||g.some(x=>b.guests.filter(y=>y.id===x.id&&typeof y.name==='string'&&y.name.trim()).length!==1))return reply({error:'Integrantes inválidos'},400);await sql.transaction([sql`UPDATE wedding_invites SET label=${b.label} WHERE id=${b.id}::uuid`,sql`UPDATE wedding_guests g SET name=x.name FROM jsonb_to_recordset(${JSON.stringify(b.guests)}::jsonb) x(id uuid,name text) WHERE g.id=x.id AND g.invite_id=${b.id}::uuid`]);return reply({ok:true});}
 return reply({error:'Operação inválida'},400);}
 if(request.method==='GET'&&url.searchParams.get('settings')==='1'){const [s]=await sql`SELECT to_char((deadline AT TIME ZONE 'America/Bahia')::date-1,'YYYY-MM-DD') AS deadline,video_url FROM wedding_settings WHERE id=1`;return reply(s);}
 if(request.method==='GET')return reply(await sql`SELECT i.*,r.submitted_at,coalesce((SELECT json_agg(json_build_object('id',g.id,'name',g.name,'attending',a.attending) ORDER BY g.name) FROM wedding_guests g LEFT JOIN wedding_rsvp_answers a ON a.guest_id=g.id WHERE g.invite_id=i.id),'[]') guests FROM wedding_invites i LEFT JOIN wedding_rsvp r ON r.invite_id=i.id WHERE NOT i.is_test ORDER BY i.label`);
 if(request.method==='POST'){const b=await request.json();if(typeof b.label!=='string'||!['festa','cerimonia'].includes(b.modality)||!Array.isArray(b.names)||!b.names.length||b.names.some(n=>typeof n!=='string'||!n.trim()))return reply({error:'Dados inválidos'},400);
 const [i]=await sql`WITH i AS (INSERT INTO wedding_invites(label,modality) VALUES (${b.label},${b.modality}) RETURNING *) , g AS (INSERT INTO wedding_guests(invite_id,name) SELECT i.id,n FROM i CROSS JOIN unnest(${b.names}::text[]) n) SELECT * FROM i`;return reply(i,201);}
 return reply({error:'Método inválido'},405);
 }
 if(!token||! /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[A-Za-z0-9_-]{10})$/i.test(token))return reply({error:'Convite inválido'},404);
 const [i]=await sql`SELECT i.id,i.label,i.modality,r.submitted_at,s.deadline,now()<s.deadline AS open FROM wedding_invites i CROSS JOIN wedding_settings s LEFT JOIN wedding_rsvp r ON r.invite_id=i.id WHERE (i.token::text=${token} OR i.short_code=${token}) AND s.id=1`;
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