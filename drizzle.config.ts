import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./lib/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  strict: true,
  verbose: true,
  dbCredentials: {
    url:
      process.env.DRIZZLE_DATABASE_URL ||
      "postgres://mediahub:mediahub_dev@127.0.0.1:5433/mediahub",
  },
});
