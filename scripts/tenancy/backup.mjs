// Full logical backup of schema public (data as JSON + schema objects as SQL text).
import pg from "pg"; import fs from "fs"; import path from "path";
const env = Object.fromEntries(fs.readFileSync(".env.local","utf8").split("\n").filter(l=>l.includes("=")).map(l=>[l.slice(0,l.indexOf("=")),l.slice(l.indexOf("=")+1).replace(/^"|"$/g,"")]));
const c = new pg.Client({connectionString: env.SUPABASE_DB_URL, ssl:{rejectUnauthorized:false}}); await c.connect();
const dir = path.resolve("..", "backups", "db-" + new Date().toISOString().replace(/[:.]/g,"-"));
fs.mkdirSync(path.join(dir,"data"), {recursive:true});
await c.query("begin isolation level repeatable read read only");
const tables = (await c.query(`select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' order by 1`)).rows.map(r=>r.relname);
let total=0;
for (const t of tables){ const r=await c.query(`select * from public."${t}"`); fs.writeFileSync(path.join(dir,"data",t+".json"), JSON.stringify(r.rows)); total+=r.rowCount; }
const schema = {
 functions: (await c.query(`select p.oid::regprocedure::text sig, pg_get_functiondef(p.oid) def from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind='f'`)).rows,
 constraints: (await c.query(`select conrelid::regclass::text t, conname, pg_get_constraintdef(oid) def from pg_constraint where connamespace='public'::regnamespace`)).rows,
 indexes: (await c.query(`select tablename, indexname, indexdef from pg_indexes where schemaname='public'`)).rows,
 policies: (await c.query(`select * from pg_policies where schemaname in ('public','storage')`)).rows,
 triggers: (await c.query(`select tgrelid::regclass::text t, tgname, pg_get_triggerdef(oid) def from pg_trigger where not tgisinternal and tgrelid in (select oid from pg_class where relnamespace='public'::regnamespace)`)).rows,
 columns: (await c.query(`select table_name, column_name, data_type, is_nullable, column_default from information_schema.columns where table_schema='public' order by table_name, ordinal_position`)).rows,
};
fs.writeFileSync(path.join(dir,"schema.json"), JSON.stringify(schema,null,1));
await c.query("commit"); await c.end();
console.log("backup:", dir, "tables:", tables.length, "rows:", total);
