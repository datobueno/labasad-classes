import type { ErrorRequestHandler } from "express";
import { ZodError } from "zod";
import multer from "multer";
export class ApiError extends Error {
  constructor(public status:number,public code:string,message:string){super(message);}
}
export const missing=(entity:string)=>new ApiError(404,"NOT_FOUND",entity+" not found");
export const conflict=(message:string)=>new ApiError(409,"CONFLICT",message);
export const invalid=(message:string)=>new ApiError(400,"INVALID_INPUT",message);
export const errorHandler:ErrorRequestHandler=(err,req,res,next)=>{
  if(res.headersSent){next(err);return;}
  if(err instanceof ApiError){res.status(err.status).json({error:{code:err.code,message:err.message}});return;}
  if(err instanceof ZodError){res.status(400).json({error:{code:"VALIDATION_ERROR",message:"Invalid request",details:err.issues}});return;}
  if(err instanceof multer.MulterError){res.status(err.code==="LIMIT_FILE_SIZE"?413:400).json({error:{code:err.code,message:"Invalid upload"}});return;}
  const dbCode=err.cause?.code??err.code;
  if(["23505","23503","23514","23502"].includes(dbCode)){res.status(409).json({error:{code:"CONFLICT",message:"Conflicting record or related resource"}});return;}
  if(String(err.code??"").startsWith("SQLITE_CONSTRAINT")){res.status(409).json({error:{code:"CONFLICT",message:"Conflicting record or related resource"}});return;}
  if(err.status===400){res.status(400).json({error:{code:"INVALID_INPUT",message:"Invalid request body"}});return;}
  if(err.status===416){res.status(416).json({error:{code:"INVALID_RANGE",message:"Requested byte range is not available"}});return;}
  if(err.status===404){res.status(404).json({error:{code:"FILE_MISSING",message:"Stored file is missing"}});return;}
  if(err.status===413){res.status(413).json({error:{code:"PAYLOAD_TOO_LARGE",message:"Request too large"}});return;}
  console.error("API error",err?.code??err?.name??"unknown");
  res.status(500).json({error:{code:"INTERNAL_ERROR",message:"Internal server error"}});
};
