import { Nav } from "../nav";
import { FlowsView } from "./view";
import { getProfile } from "@/lib/db";
import { listFlows, listRulesFor, noticedAt } from "@/lib/workflows";

export const dynamic = "force-dynamic";
// Looking through sent mail and writing a workflow both happen from here.
export const maxDuration = 300;

/** How Kevin answers the things that keep coming in (Paper Pa2C G). Claude picks from these in triage. */
export default async function Workflows() {
  const [profile, flows, rules, noticed] = await Promise.all([getProfile(), listFlows(), listRulesFor(), noticedAt()]);
  return (
    <main className="shell wf">
      <Nav on="settings" profile={profile} crumb={[{ label: "What I know", href: "/settings#rules" }, { label: "Workflows" }]} />
      <h1 className="h-page">Workflows</h1>
      <p className="sub">How you answer the things that keep coming in. I write the reply, you send it.</p>
      <FlowsView flows={flows} rules={rules} looking={noticed.running} looked={noticed.done} />
    </main>
  );
}
