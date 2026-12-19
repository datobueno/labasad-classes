import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { mkdirSync, readFileSync, readdirSync, existsSync, renameSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "./sqlite-schema.js";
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
  // Reconcile interrupted file operations; preserve unreferenced originals in recovery.
  const uploads=resolve(dataDir,"uploads"),recovery=resolve(dataDir,"recovery");
  mkdirSync(uploads,{recursive:true});
  const names=new Set((sqlite.prepare("SELECT file_path FROM documents").all() as {file_path:string}[]).map(x=>x.file_path));
  for(const name of readdirSync(uploads)){
    if(!/^[a-f0-9-]{36}\.(pdf|txt|md)(\.deleting)?$/.test(name))continue;
    const original=name.replace(/\.deleting$/,"");
    if(name.endsWith(".deleting")&&names.has(original)&&!existsSync(resolve(uploads,original)))renameSync(resolve(uploads,name),resolve(uploads,original));
    else if(name.endsWith(".deleting")||!names.has(name)){
      mkdirSync(recovery,{recursive:true});
      const target=resolve(recovery,Date.now()+"-"+name);
      renameSync(resolve(uploads,name),target);
    }
  }
  for(const name of names)if(!existsSync(resolve(uploads,name)))console.error("Missing document file",name);
  sqlite.prepare("UPDATE research SET status='failed', error='Interrupted by server restart' WHERE status='pending'").run();
  return {db:drizzle(sqlite,{schema}),close:()=>sqlite.close()};
}
export type Store=ReturnType<typeof openDatabase>["db"];
