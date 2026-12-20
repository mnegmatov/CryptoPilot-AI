import { readShadow } from "@/core/paper/shadow";
export const dynamic = "force-dynamic";
export async function GET() {
  try {
    const account = await readShadow();
    if (!account) return Response.json({status:"pending"},{status:503});
    const fresh = Date.now()-account.lastUpdated < 25*60000;
    return Response.json({strategy:"Cross20",mode:"PAPER ONLY",fresh,
      reviewAfter:new Date(account.startedAt+90*86400000),account},
      {status:fresh?200:503,headers:{"Cache-Control":"no-store"}});
  } catch {
    return Response.json({status:"unavailable"},{status:503});
  }
}
