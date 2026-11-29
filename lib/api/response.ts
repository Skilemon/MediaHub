import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { NotInitializedError } from "@/lib/db";
import { AppError, ErrorCodes, httpStatusFor } from "./errors";
import { formatZodError } from "@/lib/config/schema";

export type ApiEnvelope<T> = {
  code: number;
  message: string;
  data: T;
};

export function ok<T>(data: T, init?: ResponseInit): NextResponse {
  return NextResponse.json(
    { code: ErrorCodes.OK, message: "ok", data } satisfies ApiEnvelope<T>,
    init,
  );
}

export function fail(
  code: number,
  message: string,
  status?: number,
): NextResponse {
  return NextResponse.json(
    { code, message, data: null },
    { status: status ?? httpStatusFor(code) },
  );
}

export function handleApiError(error: unknown): NextResponse {
  if (error instanceof AppError) {
    return fail(error.code, error.message, error.httpStatus);
  }
  if (error instanceof ZodError) {
    return fail(ErrorCodes.BAD_REQUEST, formatZodError(error));
  }
  if (error instanceof NotInitializedError) {
    return fail(ErrorCodes.NOT_INITIALIZED, "系统尚未初始化");
  }
  console.error("[api] unhandled error", error);
  return fail(ErrorCodes.INTERNAL, "服务器内部错误");
}

export type RouteContext<TParams = Record<string, string>> = {
  params: Promise<TParams>;
};

export function withApi<TParams = Record<string, string>>(
  handler: (req: Request, ctx: RouteContext<TParams>) => Promise<Response>,
) {
  return async (req: Request, ctx: RouteContext<TParams>) => {
    try {
      return await handler(req, ctx);
    } catch (error) {
      return handleApiError(error);
    }
  };
}
