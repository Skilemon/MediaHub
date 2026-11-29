import { eq } from "drizzle-orm";
import { AppError, ErrorCodes } from "@/lib/api/errors";
import { isInSubtree, type AuthContext } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { jobs, organizations } from "@/lib/db/schema";

export async function loadJobInScope(ctx: AuthContext, jobId: string) {
  const [row] = await getDb()
    .select({ job: jobs, org: organizations })
    .from(jobs)
    .innerJoin(organizations, eq(jobs.orgId, organizations.id))
    .where(eq(jobs.id, jobId))
    .limit(1);
  if (!row) throw new AppError(ErrorCodes.NOT_FOUND, "任务不存在");
  if (!isInSubtree(ctx, row.org.path)) {
    throw new AppError(ErrorCodes.FORBIDDEN, "无权查看该任务");
  }
  return row;
}
