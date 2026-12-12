import type { NextConfig } from "next";
// Files attached in the email composer travel in a server action (base64). Vercel caps a request near 4.5 MB.
const nextConfig: NextConfig = { experimental: { serverActions: { bodySizeLimit: "4.5mb" } } };
export default nextConfig;
