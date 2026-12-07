import type { Metadata } from "next";
import "./landing.css";
import { Peek, Waitlist } from "./parts";

const APP = "https://hey.brief-me.app";

export const metadata: Metadata = {
  metadataBase: new URL("https://brief-me.app"),
  title: "Brief Me · Go offline. I'll keep watch.",
  description:
    "Brief Me keeps your email, Slack and calendar out until a time you choose, and only breaks through when something truly needs you. Built on Claude.",
  openGraph: {
    title: "Go offline. I'll keep watch.",
    description: "An attention firewall built on Claude. Briefs when you choose, interrupts only when it can't wait.",
    url: "https://brief-me.app",
    siteName: "Brief Me",
    images: [{ url: "/icon-512.png", width: 512, height: 512 }],
  },
};

export default function Landing() {
  return (
    <div className="lp" data-landing>
      <header className="lp-nav">
        <a className="lp-brand" href="/">
          <img src="/icon-192.png" alt="" width={28} height={28} />
          Brief Me
        </a>
        <a className="lp-signin" href={APP}>Sign in</a>
      </header>

      <main>
        <section className="lp-hero">
          <div className="lp-eyebrow">An attention firewall, built on Claude</div>
          <h1>
            Go offline.
            <br />
            <span>I&apos;ll keep watch.</span>
          </h1>
          <p className="lp-lede">
            Brief Me keeps your email, Slack and calendar out until a time you choose. It only breaks through when
            something truly needs you, and tells you why.
          </p>
          <Waitlist id="top" />
        </section>

        <section className="lp-demo" aria-label="Try it: hold to peek">
          <div className="lp-try">Try it. Press and hold.</div>
          <Peek />
        </section>

        <section className="lp-day">
          <div className="lp-eyebrow">How your day works</div>
          <h2>Meals at the right times. A snack only when you need one.</h2>
          <ol className="lp-rows">
            <li>
              <span className="lp-n">01</span>
              <div>
                <h3>A brief when you choose</h3>
                <p>
                  Morning, after lunch, end of day. A four minute audio recap of what changed, what&apos;s waiting on
                  you, and what&apos;s already handled. Listen on a walk.
                </p>
              </div>
            </li>
            <li>
              <span className="lp-n">02</span>
              <div>
                <h3>An interrupt only when it can&apos;t wait</h3>
                <p>
                  The school calling. A customer outage. The sign-in code you asked for. One line on why it broke
                  through, so you learn to trust the quiet.
                </p>
              </div>
            </li>
            <li>
              <span className="lp-n">03</span>
              <div>
                <h3>Protected space in between</h3>
                <p>
                  Everything else waits for your next brief. Nothing gets marked as seen. Hold to peek if you&apos;re
                  curious, let go and you&apos;re back to work.
                </p>
              </div>
            </li>
          </ol>
        </section>

        <section className="lp-claude">
          <div className="lp-eyebrow">Works with what you already use</div>
          <h2>No new integrations. It uses your Claude connectors.</h2>
          <p className="lp-body">
            Gmail, Slack, Calendar, Notion, your task tool. If Claude can reach it, Brief Me can watch it. Triage in the
            app, or right in Claude. Your agents keep working while you&apos;re away, and Brief Me holds your part for
            the right moment.
          </p>
          <ul className="lp-trust">
            <li><b>Never sends on its own.</b> It drafts replies. You decide.</li>
            <li><b>Easy to undo.</b> Anything it tidies is labeled and one tap from coming back.</li>
            <li><b>Gets sharper every day.</b> Each call you make teaches it what can wait, for you.</li>
          </ul>
        </section>

        <section className="lp-end">
          <h2>Get your afternoons back.</h2>
          <p className="lp-body">We&apos;re letting people in a few at a time.</p>
          <Waitlist id="bottom" />
        </section>
      </main>

      <footer className="lp-foot">
        <span>Brief Me</span>
        <a href={APP}>Sign in</a>
      </footer>
    </div>
  );
}
