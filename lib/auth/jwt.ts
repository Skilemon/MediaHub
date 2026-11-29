import { SignJWT, jwtVerify, type JWTPayload } from "jose";
import { getConfig } from "@/lib/config";
import { AppError, ErrorCodes } from "@/lib/api/errors";

const ACCESS_TYPE = "access";
const REFRESH_TYPE = "refresh";

export type AccessPayload = JWTPayload & {
  uid: string;
  orgId: string;
  role: "admin" | "user";
  tv: number;
  typ: typeof ACCESS_TYPE;
};

export type RefreshPayload = JWTPayload & {
  uid: string;
  tv: number;
  typ: typeof REFRESH_TYPE;
};

function key(secret: string) {
  return new TextEncoder().encode(secret);
}

export async function signAccessToken(user: {
  id: string;
  orgId: string;
  role: "admin" | "user";
  tokenVersion: number;
}): Promise<string> {
  const cfg = getConfig();
  return new SignJWT({
    uid: user.id,
    orgId: user.orgId,
    role: user.role,
    tv: user.tokenVersion,
    typ: ACCESS_TYPE,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${cfg.auth.accessTtlMinutes}m`)
    .sign(key(cfg.auth.jwtAccessSecret));
}

export async function signRefreshToken(user: {
  id: string;
  tokenVersion: number;
}): Promise<string> {
  const cfg = getConfig();
  return new SignJWT({
    uid: user.id,
    tv: user.tokenVersion,
    typ: REFRESH_TYPE,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${cfg.auth.refreshTtlDays}d`)
    .sign(key(cfg.auth.jwtRefreshSecret));
}

export async function verifyAccessToken(token: string): Promise<AccessPayload> {
  const cfg = getConfig();
  try {
    const { payload } = await jwtVerify(token, key(cfg.auth.jwtAccessSecret), {
      algorithms: ["HS256"],
    });
    if (payload.typ !== ACCESS_TYPE) throw new Error("wrong token type");
    return payload as AccessPayload;
  } catch {
    throw new AppError(ErrorCodes.UNAUTHORIZED, "登录已失效，请重新登录");
  }
}

export async function verifyRefreshToken(
  token: string,
): Promise<RefreshPayload> {
  const cfg = getConfig();
  try {
    const { payload } = await jwtVerify(token, key(cfg.auth.jwtRefreshSecret), {
      algorithms: ["HS256"],
    });
    if (payload.typ !== REFRESH_TYPE) throw new Error("wrong token type");
    return payload as RefreshPayload;
  } catch {
    throw new AppError(ErrorCodes.UNAUTHORIZED, "会话已过期，请重新登录");
  }
}
