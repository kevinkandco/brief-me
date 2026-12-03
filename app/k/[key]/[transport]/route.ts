import { createMcpHandler } from "mcp-handler";
import { keyMatches } from "@/lib/auth";
import { INSTRUCTIONS, registerTools } from "@/lib/mcp";

export const maxDuration = 60;

// The connector URL carries the secret: https://<host>/k/<BRIEFME_KEY>/mcp
async function handle(req: Request, ctx: { params: Promise<{ key: string; transport: string }> }) {
  const { key } = await ctx.params;
  if (!keyMatches(key)) return new Response("Not found", { status: 404 });
  const handler = createMcpHandler(
    (server) => registerTools(server),
    { serverInfo: { name: "brief-me", version: "0.1.0" }, instructions: INSTRUCTIONS },
    { basePath: `/k/${key}`, maxDuration: 60, disableSse: true }
  );
  return handler(req);
}

export { handle as GET, handle as POST, handle as DELETE };
