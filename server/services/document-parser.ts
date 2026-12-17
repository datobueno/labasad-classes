import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { invalid, ApiError } from "../middleware/errors.js";
const MAX_TEXT=2_000_000;
export type Page={page:number;startOffset:number;text:string};
export async function parseDocument(buffer:Buffer,filename:string){
  const pdf=buffer.subarray(0,5).toString()==="%PDF-";
  const ext=filename.toLowerCase().split(".").pop();
  let texts:string[]=[];
  if(pdf&&ext==="pdf"){
    const task=getDocument({data:new Uint8Array(buffer),isEvalSupported:false,useSystemFonts:true,disableFontFace:true});
    try{
      const doc=await task.promise;
      if(doc.numPages>500)throw new ApiError(413,"DOCUMENT_TOO_LONG","Maximum 500 pages");
      let total=0;
      for(let i=1;i<=doc.numPages;i++){
        const page=await doc.getPage(i);
        const content=await page.getTextContent();
        const text=content.items.map(item=>"str" in item?item.str+(item.hasEOL?"\n":" "):"").join("").trim();
        total+=text.length+2;
        if(total>MAX_TEXT)throw new ApiError(413,"DOCUMENT_TOO_LONG","Maximum two million text characters");
        texts.push(text);
        page.cleanup();
      }
    }catch(e){if(e instanceof ApiError)throw e;throw new ApiError(422,"PDF_EXTRACTION_FAILED","Invalid, encrypted or unreadable PDF");}
    finally{await task.destroy().catch(()=>{});}
  }else if(!pdf&&(ext==="txt"||ext==="md")){
    try {const decoded=new TextDecoder("utf-8",{fatal:true}).decode(buffer);if(decoded.includes("\0"))throw Error();texts=[decoded];}
    catch{throw invalid("Text must be UTF-8");}
  }else throw invalid("Only valid PDF, TXT and MD files are supported");
  let offset=0;
  const pages:Page[]=texts.map((text,i)=>{const page={page:i+1,startOffset:offset,text};offset+=text.length+2;return page;});
  const extractedText=texts.join("\n\n");
  if(extractedText.length>MAX_TEXT)throw new ApiError(413,"DOCUMENT_TOO_LONG","Maximum two million text characters");
  return {pages,extractedText,extension:pdf?"pdf":ext!,mimeType:pdf?"application/pdf":ext==="md"?"text/markdown":"text/plain",extractionStatus:extractedText.trim()?"ready":"no_text"};
}
