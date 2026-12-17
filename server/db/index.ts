import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "./schema.js";
export function openDatabase(dataDir:string) {
  mkdirSync(dataDir,{recursive:true});
  const sqlite=new Database(resolve(dataDir,"database.sqlite"));
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("busy_timeout = 5000");
  sqlite.exec("CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY)");
  const directory=fileURLToPath(new URL("./migrations/",import.meta.url));
  for (const name of readdirSync(directory).filter(n=>n.endsWith(".sql")).sort()) {
    sqlite.transaction(()=>{
      if(sqlite.prepare("SELECT name FROM _migrations WHERE name=?").get(name))return;
      sqlite.exec(readFileSync(resolve(directory,name),"utf8"));
      sqlite.prepare("INSERT INTO _migrations(name) VALUES (?)").run(name);
    })();
  }
  sqlite.prepare("UPDATE research SET status='failed', error='Interrupted by server restart' WHERE status='pending'").run();
  return {db:drizzle(sqlite,{schema}),close:()=>sqlite.close()};
}
export type Store=ReturnType<typeof openDatabase>["db"];
