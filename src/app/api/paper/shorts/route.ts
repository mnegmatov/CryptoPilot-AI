import { readShorts } from "@/core/paper/shorts";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const book = await readShorts();
    if (!book) return Response.json({pending:true},{status:202});
    return Response.json({accounts:[book.cross,book.model,book.breakout],
      startedAt:book.startedAt,cycles:book.cycles},{headers:{"Cache-Control":"no-store"}});
  } catch {
    return Response.json({error:"Unavailable"},{status:503});
  }
}
