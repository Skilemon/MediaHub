import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  boolean,
  char,
  customType,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  vector,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

const citext = customType<{ data: string; driverData: string }>({
  dataType() {
    return "citext";
  },
});

export const ORG_STATUS = ["active", "disabled"] as const;
export const USER_ROLES = ["admin", "user"] as const;
export const USER_STATUS = ["active", "disabled"] as const;
export const BLOB_KINDS = ["image", "video"] as const;
export const BLOB_STATUS = ["queued", "processing", "ready", "failed"] as const;
export const ASSET_VISIBILITY = ["org", "private"] as const;
export const JOB_STATUS = ["pending", "running", "done", "failed"] as const;

export type UserPermissions = {
  canUpload: boolean;
  canRenameAsset: boolean;
  canDeleteOwnAsset: boolean;
  canCreateChildOrg: boolean;
  canCreateUser: boolean;
  canResetSubPassword: boolean;
  maxChildOrgs: number;
  maxUsers: number;
};

export const DEFAULT_USER_PERMISSIONS: UserPermissions = {
  canUpload: true,
  canRenameAsset: true,
  canDeleteOwnAsset: true,
  canCreateChildOrg: false,
  canCreateUser: false,
  canResetSubPassword: false,
  maxChildOrgs: 0,
  maxUsers: 1,
};

export const organizations = pgTable(
  "organizations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    parentId: uuid("parent_id").references(
      (): AnyPgColumn => organizations.id,
      { onDelete: "restrict" },
    ),
    path: text("path").notNull(),
    depth: integer("depth").notNull().default(0),
    status: text("status", { enum: ORG_STATUS }).notNull().default("active"),
    storageQuota: bigint("storage_quota", { mode: "number" }),
    remark: text("remark"),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("org_parent_idx").on(t.parentId),
    index("org_path_idx").on(t.path),
  ],
);

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    username: citext("username").notNull().unique(),
    passwordHash: text("password_hash").notNull(),
    displayName: text("display_name").notNull(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "restrict" }),
    role: text("role", { enum: USER_ROLES }).notNull().default("user"),
    permissions: jsonb("permissions")
      .$type<UserPermissions>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    status: text("status", { enum: USER_STATUS }).notNull().default("active"),
    mustChangePassword: boolean("must_change_password")
      .notNull()
      .default(true),
    tokenVersion: integer("token_version").notNull().default(0),
    createdBy: uuid("created_by").references((): AnyPgColumn => users.id, {
      onDelete: "set null",
    }),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("users_org_idx").on(t.orgId)],
);

export const blobs = pgTable(
  "blobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    sha256: char("sha256", { length: 64 }).notNull(),
    kind: text("kind", { enum: BLOB_KINDS }).notNull(),
    mime: text("mime").notNull(),
    size: bigint("size", { mode: "number" }).notNull(),
    width: integer("width"),
    height: integer("height"),
    duration: doublePrecision("duration"),
    storageKey: text("storage_key"),
    displayKey: text("display_key"),
    thumbKey: text("thumb_key"),
    posterKey: text("poster_key"),
    proxyKey: text("proxy_key"),
    status: text("status", { enum: BLOB_STATUS }).notNull().default("queued"),
    aiTitle: text("ai_title"),
    aiSummary: text("ai_summary"),
    aiCategory: text("ai_category"),
    aiTags: text("ai_tags")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    aiMeta: jsonb("ai_meta")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    embedding: vector({ dimensions: 1024 }),
    searchText: text("search_text"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("blobs_org_sha256_uniq").on(t.orgId, t.sha256),
    index("blobs_status_idx").on(t.status),
  ],
);

export const assets = pgTable(
  "assets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    uploaderId: uuid("uploader_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    blobId: uuid("blob_id")
      .notNull()
      .references(() => blobs.id, { onDelete: "restrict" }),
    originalName: text("original_name").notNull(),
    kind: text("kind", { enum: BLOB_KINDS }).notNull(),
    visibility: text("visibility", { enum: ASSET_VISIBILITY })
      .notNull()
      .default("org"),
    capturedAt: timestamp("captured_at", { withTimezone: true }),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("assets_org_idx").on(t.orgId, t.uploadedAt),
    index("assets_uploader_idx").on(t.uploaderId, t.uploadedAt),
    index("assets_blob_idx").on(t.blobId),
  ],
);

export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    blobId: uuid("blob_id")
      .notNull()
      .references(() => blobs.id, { onDelete: "cascade" }),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    stage: text("stage").notNull(),
    status: text("status", { enum: JOB_STATUS }).notNull().default("pending"),
    progress: integer("progress").notNull().default(0),
    attempts: integer("attempts").notNull().default(0),
    error: text("error"),
    heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("jobs_blob_idx").on(t.blobId),
    index("jobs_status_idx").on(t.status),
  ],
);

export const searchLogs = pgTable(
  "search_logs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    orgId: uuid("org_id").notNull(),
    userId: uuid("user_id").notNull(),
    query: text("query").notNull(),
    filters: jsonb("filters").$type<Record<string, unknown>>(),
    resultCount: integer("result_count"),
    clickedAssetId: uuid("clicked_asset_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("search_logs_org_idx").on(t.orgId, t.createdAt)],
);

export type Organization = typeof organizations.$inferSelect;
export type User = typeof users.$inferSelect;
export type Blob = typeof blobs.$inferSelect;
export type Asset = typeof assets.$inferSelect;
export type Job = typeof jobs.$inferSelect;
