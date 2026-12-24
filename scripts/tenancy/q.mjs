import pg from "pg"; import fs from "fs";
const env = Object.fromEntries(fs.readFileSync(new URL("../../.env.local", import.meta.url),"utf8").split("\n").filter(l=>l.includes("=")).map(l=>[l.slice(0,l.indexOf("=")),l.slice(l.indexOf("=")+1).replace(/^"|"$/g,"")]));
const c = new pg.Client({connectionString: env.SUPABASE_DB_URL, ssl:{rejectUnauthorized:false}}); await c.connect();
const sql = process.argv[2] === "-f" ? fs.readFileSync(process.argv[3],"utf8") : process.argv.slice(2).join(" ");
try { const r = await c.query(sql); const rs = Array.isArray(r)? r : [r]; for (const x of rs) if (x.rows?.length) console.table ? console.log(JSON.stringify(x.rows, null, 0).replace(/\},\{/g,"},\n{")) : 0; } catch(e){ console.error("ERR", e.message, e.position||""); process.exitCode=1 } finally { await c.end(); }
