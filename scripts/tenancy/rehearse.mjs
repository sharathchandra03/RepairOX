// Applies the given migration files inside ONE transaction, runs checks, then ROLLS BACK.
import pg from "pg"; import fs from "fs";
const env = Object.fromEntries(fs.readFileSync(".env.local","utf8").split("\n").filter(l=>l.includes("=")).map(l=>[l.slice(0,l.indexOf("=")),l.slice(l.indexOf("=")+1).replace(/^"|"$/g,"")]));
const c = new pg.Client({connectionString: env.SUPABASE_DB_URL, ssl:{rejectUnauthorized:false}}); await c.connect();
c.on("notice", n => console.log("NOTICE:", n.message));
const files = process.argv.slice(2).filter(a=>a.endsWith(".sql"));
const checks = process.argv.slice(2).find(a=>a.endsWith(".mjs"));
await c.query("begin");
try {
  for (const f of files) { const t=Date.now(); await c.query(fs.readFileSync(f,"utf8")); console.log("applied", f, (Date.now()-t)+"ms"); }
  if (checks) { const mod = await import("./" + checks.split("/").pop()); await mod.default(c); }
  console.log("REHEARSAL OK");
} catch (e) { console.error("FAILED:", e.message, "| where:", e.where?.slice(0,300), "| pos:", e.position); process.exitCode = 1; }
finally { await c.query("rollback"); await c.end(); console.log("rolled back"); }
