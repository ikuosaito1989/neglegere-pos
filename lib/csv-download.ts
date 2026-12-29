import Papa from "papaparse";
import {csvFormulaPrefix} from "./csv-safety";
import {browserWorkBudget} from "./loading";
/** Identical quoting, CRLF separators, UTF-8 BOM and formula escaping as the
 * synchronous export. Work in bounded batches to let the overlay and cancel
 * checks render even on large local catalogues. */
export async function csvDownloadBlob(fields:string[],data:(object|unknown[])[]){
  const parts:BlobPart[]=["\ufeff"],checkpoint=browserWorkBudget();
  const size=256;
  if(!data.length)parts.push(Papa.unparse({fields,data:[]},{escapeFormulae:csvFormulaPrefix}));
  for(let i=0;i<data.length;i+=size){
    if(i)parts.push("\r\n");
    parts.push(Papa.unparse({fields,data:data.slice(i,i+size)},{header:i===0,escapeFormulae:csvFormulaPrefix}));
    await checkpoint();
  }
  return new Blob(parts,{type:"text/csv;charset=utf-8"});
}
