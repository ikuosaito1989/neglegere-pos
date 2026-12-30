// Match Neglegere's server/pos/help.ts guide schema and byte limits.
// Keep this contract in sync before changing the public manual or API.
// Every validated public article is eligible; the server parses the complete guide.
import { z } from "zod";
export const cloudManualSchema=z.object({
  schemaVersion:z.literal(1),
  articles:z.array(z.object({
    id:z.string().regex(/^[a-z-]{1,40}$/),
    title:z.string().max(100),
    purpose:z.string().max(180),
    steps:z.array(z.string().max(280)).min(1),
    notice:z.string()
  })).min(1).refine(articles=>new Set(articles.map(a=>a.id)).size===articles.length,"Duplicate article ID")
});
export function assertCloudManual(raw){
  if(Buffer.byteLength(raw,"utf8")>256*1024)throw Error("Public manual exceeds the cloud API fetch limit");
  const guide=cloudManualSchema.parse(JSON.parse(raw));
  // Reserve at least 28 KiB of the 80 KiB request budget for schemas, model
  // instructions, public facts, JSON escaping and the bounded question/history.
  const articles=guide.articles.map(({id,title,purpose,steps,notice})=>[id,title,purpose,steps,notice]);
  if(Buffer.byteLength(JSON.stringify(JSON.stringify(articles)),"utf8")>52*1024)throw Error("Public manual exceeds the reserved cloud model input budget");
  return guide;
}
