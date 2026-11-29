import { z } from "zod";
import { validatePasswordStrength } from "@/lib/auth/password";

export const dbConnectionSchema = z.object({
  host: z.string().trim().min(1, "请填写数据库主机"),
  port: z.number().int().min(1).max(65535),
  name: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[A-Za-z0-9_]+$/, "数据库名只能包含字母、数字、下划线"),
  user: z.string().trim().min(1, "请填写数据库用户"),
  password: z.string(),
  ssl: z.boolean(),
});

export const testDbSchema = z.object({
  database: dbConnectionSchema,
});

export const initSchema = z
  .object({
    database: dbConnectionSchema,
    org: z.object({
      name: z.string().trim().min(1, "请填写组织名称").max(64),
    }),
    admin: z.object({
      username: z
        .string()
        .trim()
        .min(3, "用户名至少 3 位")
        .max(32)
        .regex(/^[A-Za-z0-9_.-]+$/, "用户名只能包含字母、数字、下划线、点、中划线"),
      displayName: z.string().trim().min(1, "请填写显示名").max(64),
      password: z.string().min(1, "请填写密码"),
    }),
    ai: z
      .object({
        baseUrl: z.string().trim().max(512),
        apiKey: z.string().max(4096),
        model: z.string().trim().max(128),
        embedModel: z.string().trim().max(128),
        embedBaseUrl: z.string().trim().max(512),
        embedApiKey: z.string().max(4096),
        embeddingEnabled: z.boolean(),
      })
      .optional(),
  })
  .superRefine((value, ctx) => {
    const pwdError = validatePasswordStrength(value.admin.password);
    if (pwdError) {
      ctx.addIssue({
        code: "custom",
        path: ["admin", "password"],
        message: pwdError,
      });
    }
    if (value.admin.username.toLowerCase() === value.admin.password.toLowerCase()) {
      ctx.addIssue({
        code: "custom",
        path: ["admin", "password"],
        message: "密码不能与用户名相同",
      });
    }
    if (value.ai?.baseUrl && !value.ai.model) {
      ctx.addIssue({
        code: "custom",
        path: ["ai", "model"],
        message: "填写 AI 地址时必须填写分析任务模型名",
      });
    }
    if (value.ai?.embedBaseUrl && !value.ai.embedModel) {
      ctx.addIssue({
        code: "custom",
        path: ["ai", "embedModel"],
        message: "填写向量服务地址时必须填写向量模型名",
      });
    }
  });

export type DbConnectionInput = z.infer<typeof dbConnectionSchema>;
export type InitInput = z.infer<typeof initSchema>;
