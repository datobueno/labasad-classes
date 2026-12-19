import { it, expect } from "vitest";
import Database from "better-sqlite3";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "../db/sqlite.js";
import { websource } from "../db/sqlite-schema.js";

it("preserves existing sources when adding card details and reopening the database",()=>{
  const dir=mkdtempSync(join(tmpdir(),"source-migration-"));
  const sqlite=new Database(join(dir,"database.sqlite"));
  let store:ReturnType<typeof openDatabase>|undefined;
  try{
    sqlite.exec("CREATE TABLE _migrations (name TEXT PRIMARY KEY)");
    for(const name of ["0001_initial.sql","0002_source_order.sql"]){
      sqlite.exec(readFileSync(new URL("../db/migrations/"+name,import.meta.url),"utf8"));
      sqlite.prepare("INSERT INTO _migrations(name) VALUES (?)").run(name);
    }
    // Historical fixture: only the source row is needed; normal runtime enforces FKs.
    sqlite.pragma("foreign_keys = OFF");
    sqlite.prepare("INSERT INTO sources(id,research_id,title,url,excerpt,position,retrieved_at) VALUES (?,?,?,?,?,?,?)")
      .run("old-source","old-research","Original title","https://example.com/old","Original excerpt",0,"2026-01-01");
    sqlite.close();
    store=openDatabase(dir);
    const original=store.db.select().from(websource).get();
    expect(original).toMatchObject({id:"old-source",title:"Original title",excerpt:"Original excerpt",siteName:null,explanation:null,author:null});
    store.close();store=undefined;
    store=openDatabase(dir);
    expect(store.db.select().from(websource).get()).toEqual(original);
  }finally{
    if(sqlite.open)sqlite.close();
    store?.close();
    rmSync(dir,{recursive:true,force:true});
  }
});
