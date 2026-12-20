import { pgTable, text, integer, jsonb, boolean, index, primaryKey, uniqueIndex } from "drizzle-orm/pg-core";
const id = () => text("id").primaryKey();
const dates = () => ({ createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull() });
export const folders = pgTable("folders", {
  id: id(), parentId: text("parent_id").references((): any => folders.id, {onDelete:"restrict"}), name: text("name").notNull(), ...dates()
});
export const documents = pgTable("documents", {
  position: integer("position").notNull().default(0),
  id:id(), folderId:text("folder_id").references(()=>folders.id,{onDelete:"restrict"}), title:text("title").notNull(), authors:text("authors").notNull(), filePath:text("file_path").notNull().unique(), mimeType:text("mime_type").notNull(), extractedText:text("extracted_text").notNull(), pages:jsonb("pages").$type<{page:number;startOffset:number;text:string}[]>().notNull(), extractionStatus:text("extraction_status").notNull(), size:integer("size").notNull(), ...dates()
},t=>[index("documents_folder").on(t.folderId)]);
export const highlights = pgTable("highlights", {
  id:id(), documentId:text("document_id").notNull().references(()=>documents.id,{onDelete:"cascade"}), selectedText:text("selected_text").notNull(), page:integer("page"), startOffset:integer("start_offset").notNull(), endOffset:integer("end_offset").notNull(), anchor:jsonb("anchor").$type<{prefix:string;suffix:string}>().notNull(), color:text("color").notNull(), note:text("note").notNull(), isFavorite:boolean("is_favorite").notNull(), ...dates()
},t=>[index("highlights_document").on(t.documentId)]);
export const questions = pgTable("questions", {
  id:id(), documentId:text("document_id").notNull().references(()=>documents.id,{onDelete:"cascade"}), content:text("content").notNull(), ...dates()
},t=>[index("questions_document").on(t.documentId)]);
export const readerAnnotations = pgTable("reader_annotations", {
  highlightId: text("highlight_id").primaryKey().references(()=>highlights.id,{onDelete:"cascade"}),
  documentId: text("document_id").notNull().references(()=>documents.id,{onDelete:"cascade"}),
  annotationId: text("annotation_id").notNull(), version: integer("version").notNull(),
  fileDigest: text("file_digest").notNull(), position: jsonb("position").$type<import('../services/reader-anchor.js').ReaderPosition>().notNull(),
  sortIndex: text("sort_index").notNull(), ...dates()
},t=>[uniqueIndex("reader_annotation_identity").on(t.documentId,t.annotationId)]);
export const highlightQuestions = pgTable("highlight_questions", {
  highlightId:text("highlight_id").notNull().references(()=>highlights.id,{onDelete:"cascade"}), questionId:text("question_id").notNull().references(()=>questions.id,{onDelete:"cascade"})
},t=>[primaryKey({columns:[t.highlightId,t.questionId]}),index("hq_question").on(t.questionId)]);
export const conversations = pgTable("conversations", {
  id:id(), documentId:text("document_id").notNull().references(()=>documents.id,{onDelete:"cascade"}), ...dates()
},t=>[index("conversations_document").on(t.documentId)]);
export const messages = pgTable("messages", {
  id:id(), conversationId:text("conversation_id").notNull().references(()=>conversations.id,{onDelete:"cascade"}), role:text("role").$type<"user"|"assistant">().notNull(), content:text("content").notNull(), createdAt:text("created_at").notNull()
},t=>[index("messages_conversation").on(t.conversationId)]);
export type Usage={inputTokens:number;outputTokens:number;searchCalls:number;scrapeCalls:number};
export const research = pgTable("research",{
  id:id(), messageId:text("message_id").notNull().references(()=>messages.id,{onDelete:"cascade"}), queries:jsonb("queries").$type<string[]>().notNull(), status:text("status").$type<"pending"|"completed"|"failed">().notNull(), usage:jsonb("usage").$type<Usage>().notNull(), answerMessageId:text("answer_message_id").references(()=>messages.id,{onDelete:"cascade"}), error:text("error"), ...dates()
},t=>[uniqueIndex("research_message").on(t.messageId),index("research_answer").on(t.answerMessageId)]);
export const researchProgress = pgTable("research_progress", {
  researchId: text("research_id").primaryKey().references(() => research.id, { onDelete: "cascade" }),
  snapshot: jsonb("snapshot").$type<import('../services/research-progress.js').ResearchProgress>().notNull(),
  heartbeatAt: text("heartbeat_at").notNull(),
  deadlineAt: text("deadline_at").notNull(),
});
export const websource = pgTable("websource",{
  siteName:text("site_name"), explanation:text("explanation"), author:text("author"),
  id:id(), researchId:text("research_id").notNull().references(()=>research.id,{onDelete:"cascade"}), title:text("title").notNull(), url:text("url").notNull(), excerpt:text("excerpt").notNull(), position:integer("position").notNull().default(0), retrievedAt:text("retrieved_at").notNull()
},t=>[uniqueIndex("websource_research_url").on(t.researchId,t.url)]);
