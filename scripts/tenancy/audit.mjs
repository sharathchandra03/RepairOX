import pg from "pg"; import fs from "fs";
const env = Object.fromEntries(fs.readFileSync(".env.local","utf8").split("\n").filter(l=>l.includes("=")).map(l=>[l.slice(0,l.indexOf("=")),l.slice(l.indexOf("=")+1).replace(/^"|"$/g,"")]));
const c = new pg.Client({connectionString: env.SUPABASE_DB_URL, ssl:{rejectUnauthorized:false}}); await c.connect();
const t = await c.query(`
select c.relname t, c.relrowsecurity rls, c.reltuples::bigint est,
 exists(select 1 from information_schema.columns where table_schema='public' and table_name=c.relname and column_name='organization_id') has_org,
 (select is_nullable from information_schema.columns where table_schema='public' and table_name=c.relname and column_name='organization_id') org_null,
 exists(select 1 from information_schema.columns where table_schema='public' and table_name=c.relname and column_name='branch_id') has_branch,
 (select string_agg(p.polname||':'||p.polcmd::text||':'||coalesce(pg_get_expr(p.polqual,p.polrelid),'')||'|'||coalesce(pg_get_expr(p.polwithcheck,p.polrelid),''), ' ## ') from pg_policy p where p.polrelid=c.oid) pols
from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' order by 1`);
const orgs = await c.query("select * from organizations");
console.log("ORGS", JSON.stringify(orgs.rows));
const out=[];
for (const r of t.rows){ const p=r.pols||''; out.push({t:r.t,rls:r.rls,org:r.has_org,orgNull:r.org_null,branch:r.has_branch,
 polOrg:/auth_org_id|auth_member_of_org|organization_id/.test(p), polTrue: /:\s*true\s*\|/.test(':'+p) || /\|true(\s|$)/.test(p), npol: p? p.split(' ## ').length:0});}

console.log("total", out.length);
console.log("NO RLS:", out.filter(o=>!o.rls).map(o=>o.t).join(", "));
console.log("NO ORG COL:", out.filter(o=>!o.org).map(o=>o.t).join(", "));
console.log("ORG NULLABLE:", out.filter(o=>o.org&&o.orgNull==='YES').map(o=>o.t).join(", "));
console.log("HAS ORG BUT POLICIES DON'T MENTION ORG:", out.filter(o=>o.org&&!o.polOrg).map(o=>o.t+"("+o.npol+")").join(", "));
await c.end();
