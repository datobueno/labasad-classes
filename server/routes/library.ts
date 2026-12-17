import { Router } from "express";
import { randomUUID } from "node:crypto";
import { eq, and, isNull, sql } from "drizzle-orm";
import multer from "multer";
import { z } from "zod";
import type { Store } from "../db/index.js";
import { folders,documents } from "../db/schema.js";
import { storage,MAX_FILE_SIZE } from "../services/storage.js";
import { parseDocument } from "../services/document-parser.js";
import { missing,invalid,conflict } from "../middleware/errors.js";
const name=z.string().trim().min(1).max(250);
const folderId=z.string().uuid().nullable();
const folderCreate=z.object({name,parentId:folderId.optional()}).strict();
const docPatch=z.object({title:name.optional(),authors:z.string().trim().max(500).optional(),folderId:folderId.optional()}).strict();
export const now=()=>new Date().toISOString();
export const dates=()=>{const t=now();return {createdAt:t,updatedAt:t};};
export const getDocument=(db:Store,id:string)=>{const d=db.select().from(documents).where(eq(documents.id,id)).get();if(!d)throw missing("Document");return d;};
function metadata(d:typeof documents.$inferSelect){
  const {filePath,extractedText,pages,...rest}=d;
  return {...rest,pageCount:pages.length};
}
export function libraryRoutes(db:Store,dataDir:string){
  const r=Router(), files=storage(dataDir);
  const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:MAX_FILE_SIZE,files:1,fields:3,fieldSize:2048,parts:4}});
  function folder(id:string){const f=db.select().from(folders).where(eq(folders.id,id)).get();if(!f)throw missing("Folder");return f;}
  r.get("/folders",(_,res)=>res.json(db.select().from(folders).all()));
  r.post("/folders",(req,res)=>{
    const b=folderCreate.parse(req.body);if(b.parentId)folder(b.parentId);
    const f={id:randomUUID(),name:b.name,parentId:b.parentId??null,...dates()};
    db.insert(folders).values(f).run();res.status(201).json(f);
  });
  r.patch("/folders/:id",(req,res)=>{
    const old=folder(req.params.id),b=folderCreate.partial().parse(req.body);
    let p=b.parentId;
    while(p){if(p===old.id)throw invalid("Folder cycle");p=folder(p).parentId;}
    db.update(folders).set({...b,updatedAt:now()}).where(eq(folders.id,old.id)).run();res.json(folder(old.id));
  });
  r.delete("/folders/:id",(req,res)=>{
    const f=folder(req.params.id);
    if(db.select({id:folders.id}).from(folders).where(eq(folders.parentId,f.id)).get()||db.select({id:documents.id}).from(documents).where(eq(documents.folderId,f.id)).get())throw conflict("Move or delete folder contents first");
    db.delete(folders).where(eq(folders.id,f.id)).run();res.sendStatus(204);
  });
  r.get("/documents",(_,res)=>res.json(db.select().from(documents).all().map(metadata)));
  r.post("/documents",upload.single("file"),async(req,res)=>{
    if(!req.file)throw invalid("File required");
    const b=z.object({title:name.optional(),authors:z.string().max(500).optional(),folderId:z.string().uuid().optional()}).strict().parse(req.body);
    if(b.folderId)folder(b.folderId);
    const parsed=await parseDocument(req.file.buffer,req.file.originalname);
    const id=randomUUID(),filePath=id+"."+parsed.extension;
    const {extension,...fields}=parsed;
    const d={id,filePath,folderId:b.folderId??null,title:b.title??req.file.originalname.slice(0,250),authors:b.authors??"",size:req.file.size,...fields,...dates()};
    await files.save(filePath,req.file.buffer);
    try{db.insert(documents).values(d).run();}catch(e){await files.remove(filePath).catch(()=>{});throw e;}
    res.status(201).json(metadata(d));
  });
  r.get("/documents/:id",(req,res)=>res.json(metadata(getDocument(db,req.params.id))));
  r.get("/documents/:id/content",(req,res)=>{const d=getDocument(db,req.params.id);res.json({text:d.extractedText,pages:d.pages,extractionStatus:d.extractionStatus});});
  r.get("/documents/:id/file",(req,res,next)=>{
    const d=getDocument(db,req.params.id);
    res.type(d.mimeType).set("Content-Disposition","inline").set("Cache-Control","private, no-store");
    res.sendFile(files.path(d.filePath),{acceptRanges:true,cacheControl:false},err=>{if(err)next(err);});
  });
  r.patch("/documents/:id",(req,res)=>{
    const d=getDocument(db,req.params.id),b=docPatch.parse(req.body);if(b.folderId)folder(b.folderId);
    db.update(documents).set({...b,updatedAt:now()}).where(eq(documents.id,d.id)).run();
    res.json(metadata(getDocument(db,d.id)));
  });
  r.delete("/documents/:id",async(req,res)=>{
    const d=getDocument(db,req.params.id);await files.stageDelete(d.filePath);
    try{db.delete(documents).where(eq(documents.id,d.id)).run();}catch(e){await files.restore(d.filePath);throw e;}
    await files.remove(d.filePath+".deleting").catch(()=>console.error("Pending upload cleanup",d.id));res.sendStatus(204);
  });
  return r;
}
