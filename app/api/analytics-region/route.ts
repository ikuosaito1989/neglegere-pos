import {getCloudflareContext} from "@opennextjs/cloudflare";
export const dynamic = "force-dynamic";
export async function GET(){
  let allowed=false;
  try{allowed=getCloudflareContext().cf?.country==="JP";}catch{}
  return Response.json({allowed},{headers:{"Cache-Control":"private, no-store, max-age=0","Vary":"CF-IPCountry"}});
}
