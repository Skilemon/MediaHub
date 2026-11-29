import { existsSync } from "node:fs";
import { withApi, ok } from "@/lib/api/response";
import {
  getConfigError,
  getConfigPath,
  isInitialized,
} from "@/lib/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withApi(async () => {
  const configError = getConfigError();
  return ok({
    initialized: configError ? false : isInitialized(),
    configExists: existsSync(getConfigPath()),
    configError,
  });
});
