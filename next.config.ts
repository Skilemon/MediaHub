import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  serverExternalPackages: [
    "sharp",
    "pg",
    "pg-boss",
    "@node-rs/argon2",
    "pino",
    "file-type",
  ],
  outputFileTracingExcludes: {
    "*": ["./data/**", "./.data/**", "./docs/**"],
  },
};

export default nextConfig;
