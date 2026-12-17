import { mkdir, writeFile, rename, unlink } from "node:fs/promises";
import { resolve } from "node:path";
import { invalid } from "../middleware/errors.js";
export const MAX_FILE_SIZE=20*1024*1024;
export function storage(dataDir:string){
  const root=resolve(dataDir,"uploads");
  function path(name:string){
    if(!/^[a-f0-9-]{36}\.(pdf|txt|md)(\.deleting)?$/.test(name))throw invalid("Invalid storage identifier");
    return resolve(root,name);
  }
  return {
    path,
    async save(name:string,bytes:Buffer){await mkdir(root,{recursive:true});await writeFile(path(name),bytes,{flag:"wx",mode:0o600});},
    async remove(name:string){await unlink(path(name));},
    async stageDelete(name:string){await rename(path(name),path(name+".deleting"));},
    async restore(name:string){await rename(path(name+".deleting"),path(name));},
  };
}
