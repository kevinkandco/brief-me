export const dynamic = "force-dynamic";
export const metadata = { title: "Open Brief Me for Mac" };

/** After a browser sign-in started from the Mac app: hand the session back to the app. */
export default async function MacHandoff({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const { t } = await searchParams;
  const link = `briefme://pair?t=${encodeURIComponent(t ?? "")}`;
  return (
    <main className="signin">
      <div className="si-in">
        <img className="si-logo" src="/apple-touch-icon.png" alt="" width={56} height={56} />
        <div className="eyebrow">Brief Me for Mac</div>
        <h1>You&apos;re signed in.</h1>
        <p className="sub">Head back to the menu bar app. You can close this tab.</p>
        <a className="si-google" href={link}>Open Brief Me for Mac</a>
        <script dangerouslySetInnerHTML={{ __html: `location.href=${JSON.stringify(link)}` }} />
      </div>
    </main>
  );
}
