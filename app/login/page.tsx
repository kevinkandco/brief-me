import { login } from "../actions";

export default async function Login({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <main className="shell" style={{ maxWidth: 420, paddingTop: 80 }}>
      <h1>Brief Me</h1>
      <p className="sub">Enter your access key.</p>
      <form action={login} style={{ display: "flex", gap: 8 }}>
        <input type="password" name="key" autoFocus style={{ flex: 1 }} aria-label="Access key" />
        <button className="primary" type="submit">Open</button>
      </form>
      {error ? <p className="fine" style={{ color: "var(--bad)" }}>That key didn&apos;t match.</p> : null}
    </main>
  );
}
