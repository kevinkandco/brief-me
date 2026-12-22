import type { NextConfig } from "next";
// Files attached in the email composer travel in a server action (base64). Vercel caps a request near 4.5 MB.
// BM_BUILD names this deployment, so proxy.ts can tell when an open tab and the server are on different versions.
const build = process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_GIT_COMMIT_SHA || "dev";
const nextConfig: NextConfig = { env: { BM_BUILD: build }, experimental: { serverActions: { bodySizeLimit: "4.5mb" } } };
export default nextConfig;
