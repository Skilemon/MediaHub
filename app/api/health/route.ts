import { isInitialized } from "@/lib/config";
import { getPool } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const initialized = isInitialized();
  let db = "skipped";

  if (initialized) {
    try {
      const pool = getPool();
      await pool.query("select 1");
      db = "ok";
    } catch {
      db = "error";
    }
  }

  return Response.json(
    {
      code: 0,
      message: "ok",
      data: {
        status: initialized ? "ok" : "setup_required",
        initialized,
        db,
        time: new Date().toISOString(),
      },
    },
    { status: 200 },
  );
}
