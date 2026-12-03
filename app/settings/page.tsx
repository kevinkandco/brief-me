import { Nav } from "../nav";
import { saveProfile } from "../actions";
import { getProfile } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function Settings() {
  const profile = await getProfile();
  const host = process.env.PUBLIC_BASE_URL ?? "";
  const connectorUrl = `${host}/k/${process.env.BRIEFME_KEY ?? ""}/mcp`;
  return (
    <main className="shell">
      <Nav on="settings" profile={profile} />
      <h1>What matters</h1>
      <p className="sub">Brief Me reads this before every run. Write it the way you&apos;d brief a chief of staff. It also suggests edits from your grades.</p>
      <form action={saveProfile}>
        <textarea name="judgment_md" defaultValue={profile.judgment_md} aria-label="Judgment profile" />
        <div style={{ display: "flex", gap: 18, alignItems: "center", flexWrap: "wrap", margin: "14px 0" }}>
          <label><input type="checkbox" name="shadow_mode" defaultChecked={profile.shadow_mode} /> Shadow mode (log interrupts, don&apos;t send)</label>
          <label>Cooldown <input type="number" name="cooldown_minutes" defaultValue={profile.cooldown_minutes} min={5} style={{ width: 80 }} /> min</label>
        </div>
        <button className="primary" type="submit">Save</button>
      </form>

      <div className="label">Connect to Claude</div>
      <p className="fine">
        In Claude, go to Settings, Connectors, Add custom connector, and paste this URL. Then install the Brief Me skill and schedule it.
      </p>
      <p className="fine"><code style={{ wordBreak: "break-all", userSelect: "all" }}>{connectorUrl}</code>
      </p>
    </main>
  );
}
