import { Router } from "express";
import { randomUUID } from "node:crypto";
import { eq,and } from "drizzle-orm";
import { z } from "zod";
import type { Store } from "../db/index.js";
import { highlights,questions,highlightQuestions } from "../db/schema.js";
import { getDocument,dates,now } from "./library.js";
import { missing,invalid } from "../middleware/errors.js";
const attrs=z.object({color:z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),note:z.string().max(10000).optional(),isFavorite:z.boolean().optional()}).strict();
const selection=z.object({selectedText:z.string().min(1).max(20000),startOffset:z.number().int().nonnegative(),endOffset:z.number().int().positive(),page:z.number().int().positive().nullable().optional()}).strict();
const create=selection.merge(attrs);
const qSchema=z.object({content:z.string().trim().min(1).max(4000)}).strict();
export function annotationRoutes(db:Store){
  const r=Router();
  function h(id:string){const item=db.select().from(highlights).where(eq(highlights.id,id)).get();if(!item)throw missing("Highlight");return item;}
  function q(id:string){const item=db.select().from(questions).where(eq(questions.id,id)).get();if(!item)throw missing("Question");return item;}
  function view(item:typeof highlights.$inferSelect){return {...item,questionIds:db.select({id:highlightQuestions.questionId}).from(highlightQuestions).where(eq(highlightQuestions.highlightId,item.id)).all().map(x=>x.id)};}
  function anchor(documentId:string,b:z.infer<typeof selection>){
    const d=getDocument(db,documentId),{startOffset:s,endOffset:e,selectedText:t}=b;
    if(e<=s||e>d.extractedText.length||d.extractedText.slice(s,e)!==t)throw invalid("Selection does not match document offsets");
    const page=d.pages.find(p=>s>=p.startOffset&&s<p.startOffset+p.text.length)?.page??null;
    if(b.page!=null&&b.page!==page)throw invalid("Selection page mismatch");
    return {selectedText:t,startOffset:s,endOffset:e,page,anchor:{prefix:d.extractedText.slice(Math.max(0,s-80),s),suffix:d.extractedText.slice(e,e+80)}};
  }
  r.get("/documents/:id/highlights",(req,res)=>{getDocument(db,req.params.id);res.json(db.select().from(highlights).where(eq(highlights.documentId,req.params.id)).all().map(view));});
  r.post("/documents/:id/highlights",(req,res)=>{
    const b=create.parse(req.body),a=anchor(req.params.id,b);
    const item={id:randomUUID(),documentId:req.params.id,...a,color:b.color??"#fff09b",note:b.note??"",isFavorite:b.isFavorite??false,...dates()};
    db.insert(highlights).values(item).run();res.status(201).json(view(item));
  });
  r.patch("/highlights/:id",(req,res)=>{
    const item=h(req.params.id),b=create.partial().extend({questionIds:z.array(z.string().uuid()).max(100).optional()}).strict().parse(req.body);
    const {selectedText,startOffset,endOffset,page,questionIds,...rest}=b;
    const reposition=selectedText!==undefined||startOffset!==undefined||endOffset!==undefined||page!==undefined;
    const a=reposition?anchor(item.documentId,{selectedText:selectedText??item.selectedText,startOffset:startOffset??item.startOffset,endOffset:endOffset??item.endOffset,page}):{};
    if(questionIds)for(const id of questionIds)if(q(id).documentId!==item.documentId)throw invalid("Question belongs to another document");
    db.transaction(tx=>{
      tx.update(highlights).set({...rest,...a,updatedAt:now()}).where(eq(highlights.id,item.id)).run();
      if(questionIds){tx.delete(highlightQuestions).where(eq(highlightQuestions.highlightId,item.id)).run();for(const id of new Set(questionIds))tx.insert(highlightQuestions).values({highlightId:item.id,questionId:id}).run();}
    });
    res.json(view(h(item.id)));
  });
  r.delete("/highlights/:id",(req,res)=>{h(req.params.id);db.delete(highlights).where(eq(highlights.id,req.params.id)).run();res.sendStatus(204);});
  r.get("/documents/:id/questions",(req,res)=>{getDocument(db,req.params.id);res.json(db.select().from(questions).where(eq(questions.documentId,req.params.id)).all());});
  r.post("/documents/:id/questions",(req,res)=>{getDocument(db,req.params.id);const b=qSchema.parse(req.body),item={id:randomUUID(),documentId:req.params.id,...b,...dates()};db.insert(questions).values(item).run();res.status(201).json(item);});
  r.patch("/questions/:id",(req,res)=>{q(req.params.id);db.update(questions).set({...qSchema.parse(req.body),updatedAt:now()}).where(eq(questions.id,req.params.id)).run();res.json(q(req.params.id));});
  r.delete("/questions/:id",(req,res)=>{q(req.params.id);db.delete(questions).where(eq(questions.id,req.params.id)).run();res.sendStatus(204);});
  r.put("/highlights/:id/questions/:questionId",(req,res)=>{
    const a=h(req.params.id),b=q(req.params.questionId);if(a.documentId!==b.documentId)throw invalid("Question belongs to another document");
    db.insert(highlightQuestions).values({highlightId:a.id,questionId:b.id}).onConflictDoNothing().run();res.sendStatus(204);
  });
  r.delete("/highlights/:id/questions/:questionId",(req,res)=>{
    const a=h(req.params.id),b=q(req.params.questionId);if(a.documentId!==b.documentId)throw invalid("Question belongs to another document");
    db.delete(highlightQuestions).where(and(eq(highlightQuestions.highlightId,a.id),eq(highlightQuestions.questionId,b.id))).run();res.sendStatus(204);
  });
  return r;
}
