import type { Metadata } from "next";
import "./landing.css";
import { Waitlist } from "./parts";

const APP = "https://hey.brief-me.app";

export const metadata: Metadata = {
  metadataBase: new URL("https://brief-me.app"),
  title: "Brief Me · 214 messages came in. One needed you.",
  description:
    "Brief Me watches your email, Slack, calendar and Claude while you go offline. It interrupts you only for what truly can't wait, and briefs you on the rest when you're back.",
  openGraph: {
    title: "214 messages came in. One needed you.",
    description: "Go offline. Brief Me keeps watch, interrupts only when it can't wait, and briefs you when you're back.",
    url: "https://brief-me.app",
    siteName: "Brief Me",
    images: [{ url: "/icon-512.png", width: 512, height: 512 }],
  },
};

/* What came in on one afternoon, trimmed. */
const STREAM: [string, string][] = [
  ["Slack", "#growth: anyone have the Q4 deck?"],
  ["Gmail", "Your Uber receipt"],
  ["Calendar", "Dana moved Thursday sync to 3:30"],
  ["Gmail", "Seattle City Light: final notice"],
  ["Slack", "@kevin can you look at this when you get a sec"],
  ["Linear", "4 issues moved to In review"],
  ["Gmail", "The Download: AI agents edition"],
  ["Claude", "Code session finished: fix sign-in redirect"],
  ["Slack", "#random: lunch?"],
  ["Gmail", "Maya: comments on the Q1 plan"],
  ["Notion", "Roadmap page edited by Sam"],
  ["Gmail", "Stripe: your weekly payout"],
];

/* Deterministic scatter of 214 pings across 8 AM to 6 PM. */
function pings(n: number) {
  const out: number[] = [];
  let s = 7;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280), s / 233280);
  for (let i = 0; i < n; i++) out.push(Math.min(99.5, Math.max(0.5, ((rnd() + rnd() + rnd()) / 3) * 120 - 10)));
  return out;
}
const pct = (h: number, m = 0) => ((h - 8 + m / 60) / 10) * 100; // 8 AM .. 6 PM

export default function Landing() {
  const ticks = pings(214);
  return (
    <div className="lp" data-landing>
      <header className="lp-wrap lp-nav">
        <a className="lp-brand" href="/">
          <img src="/icon-192.png" alt="" width={28} height={28} />
          Brief Me
        </a>
        <nav>
          <a href="#how">How it works</a>
          <a href={APP}>Sign in</a>
          <a className="lp-navcta" href="#join">Join the waitlist</a>
        </nav>
      </header>

      {/* 1. Hero: the outcome, on a lock screen */}
      <section className="lp-wrap lp-hero">
        <div className="lp-hero-copy">
          <div className="lp-eyebrow">While you were offline · 1:15 to 6:00 PM</div>
          <h1>
            214 messages came in. <span>One needed you.</span>
          </h1>
          <p className="lp-lede">
            Brief Me watches your email, Slack, calendar and Claude while you go offline. It interrupts you only for
            what truly can&apos;t wait, and briefs you on the rest when you&apos;re back.
          </p>
          <Waitlist id="top" />
          <p className="lp-fine">Built on Claude. Uses the connectors you already have.</p>
        </div>
        <div className="lp-phone" aria-hidden>
          <div className="lp-lock">
            <div className="lp-lock-date">Thursday, December 3</div>
            <div className="lp-lock-time">3:12</div>
            <div className="lp-lock-focus">Focus · Brief Me is watching</div>
            <div className="lp-notif">
              <img className="lp-notif-icon" src="/icon-192.png" alt="" width={38} height={38} />
              <div className="lp-notif-body">
                <div className="lp-notif-top"><b>Brief Me</b><span>now</span></div>
                <div className="lp-notif-t">Seattle City Light bill is past due ($423.84). Pay today to avoid a shutoff.</div>
                <div className="lp-notif-why">The only thing that needed you this afternoon. 213 others can wait.</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 2. The firewall: everything checked, almost nothing through */}
      <section className="lp-fw" id="how">
        <div className="lp-wrap">
          <div className="lp-eyebrow">An attention firewall</div>
          <h2>Everything gets checked. Almost nothing gets through.</h2>
          <div className="lp-fw-grid">
            <div className="lp-stream-wrap">
              <div className="lp-col-h">Coming in</div>
              <ul className="lp-stream">
                {STREAM.map(([src, t], i) => (
                  <li key={i} style={{ animationDelay: `${i * 0.5}s` }}>
                    <b>{src}</b>
                    <span>{t}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="lp-wall" aria-hidden>
              <i />
              <span>Brief Me checks each one against what matters to you</span>
            </div>
            <div>
              <div className="lp-col-h">What happened</div>
              <ol className="lp-out">
                <li className="now">
                  <div className="lp-big">1</div>
                  <div>
                    <h3>Interrupted you</h3>
                    <p>Seattle City Light shutoff notice, 3:12 PM, with one line on why.</p>
                  </div>
                </li>
                <li>
                  <div className="lp-big">3</div>
                  <div>
                    <h3>Held for your 6 PM brief</h3>
                    <p>Maya&apos;s Q1 comments, Dana&apos;s moved sync, an @mention. One reply already drafted.</p>
                  </div>
                </li>
                <li className="quiet">
                  <div className="lp-big">210</div>
                  <div>
                    <h3>Filed quietly</h3>
                    <p>Newsletters, receipts, alerts. Labeled, never deleted, one tap to bring back.</p>
                  </div>
                </li>
              </ol>
            </div>
          </div>
        </div>
      </section>

      {/* 3. Your day, before and after */}
      <section className="lp-wrap lp-day">
        <div className="lp-eyebrow">Your day</div>
        <h2>Same 214 messages. Four moments instead of 214.</h2>
        <div className="lp-tl">
          <div className="lp-tl-row">
            <div className="lp-tl-lbl">Without Brief Me<small>214 pings, all day</small></div>
            <div className="lp-tl-track"><div>
              {ticks.map((x, i) => (
                <i key={i} className="lp-tick" style={{ left: `${x}%`, height: `${12 + ((i * 37) % 26)}px` }} />
              ))}
            </div></div>
          </div>
          <div className="lp-tl-row">
            <div className="lp-tl-lbl">With Brief Me<small>3 briefs, 1 interrupt</small></div>
            <div className="lp-tl-track with"><div>
              <span className="lp-focus" style={{ left: `${pct(8, 50)}%`, width: `${pct(12, 40) - pct(8, 50)}%` }}>Deep work</span>
              <span className="lp-focus" style={{ left: `${pct(13, 15)}%`, width: `${pct(17, 45) - pct(13, 15)}%` }}>Offline</span>
              <span className="lp-mark brief" style={{ left: `${pct(8, 20)}%` }}><i />Brief</span>
              <span className="lp-mark brief" style={{ left: `${pct(12, 50)}%` }}><i />Brief</span>
              <span className="lp-mark now" style={{ left: `${pct(15, 12)}%` }}><i />Interrupt</span>
              <span className="lp-mark brief" style={{ left: `${pct(17, 55)}%` }}><i />Brief</span>
            </div></div>
          </div>
          <div className="lp-tl-axis">
            <span />
            <div>{["8 AM", "10", "12 PM", "2", "4", "6 PM"].map((t) => <span key={t}>{t}</span>)}</div>
          </div>
        </div>
      </section>

      {/* 4. The three moments, as they look in the app */}
      <section className="lp-wrap lp-moments">
        <div className="lp-eyebrow">What you actually see</div>
        <h2>Less app. Three moments that matter.</h2>
        <div className="lp-cards">
          <article>
            <div className="lp-shot lp-shot-dark">
              <div className="lp-mini-notif">
                <div className="lp-notif-top"><b>Brief Me</b><span>now</span></div>
                <div className="lp-notif-t">Dana needs a yes on the venue by 4. It&apos;s $2,400 and she&apos;s holding it for you.</div>
                <div className="lp-notif-why">Why now: it expires in 45 min, and Dana&apos;s asks come first.</div>
              </div>
            </div>
            <h3>The interrupt</h3>
            <p>Rare, and it always says why. If it got it wrong, one tap teaches it.</p>
          </article>
          <article>
            <div className="lp-shot">
              <div className="lp-player">
                <div className="lp-play"><svg viewBox="0 0 24 24" width="18" height="18"><path d="M8 5v14l11-7z" fill="currentColor" /></svg></div>
                <div className="lp-player-main">
                  <b>Your 6 PM brief</b>
                  <div className="lp-wave">{Array.from({ length: 30 }, (_, i) => <i key={i} style={{ height: `${5 + ((i * 53) % 17)}px` }} className={i < 10 ? "on" : ""} />)}</div>
                </div>
                <span className="lp-dur">4:12</span>
              </div>
              <ul className="lp-chapters">
                <li><span>Needs you</span><b>2</b></li>
                <li><span>Waiting on others</span><b>3</b></li>
                <li><span>Handled while you were out</span><b>12</b></li>
              </ul>
            </div>
            <h3>The brief</h3>
            <p>At the times you pick. Listen on a walk, or skim it. Replies are drafted and waiting for you.</p>
          </article>
          <article>
            <div className="lp-shot">
              <div className="lp-receipt">
                <div className="lp-eyebrow">While you were away</div>
                <div className="lp-receipt-h">4 hours 45 min offline.</div>
                <div className="lp-receipt-sub">Nothing slipped. Here&apos;s the proof.</div>
                <div className="lp-receipt-n">
                  <div><b>214</b>watched</div>
                  <div><b>1</b>interrupt</div>
                  <div><b>0</b>missed</div>
                </div>
              </div>
            </div>
            <h3>The receipt</h3>
            <p>When you come back, proof that nothing slipped. That&apos;s how you learn to trust the quiet.</p>
          </article>
        </div>
      </section>

      {/* 5. Learns you */}
      <section className="lp-wrap lp-learn">
        <div className="lp-learn-copy">
          <div className="lp-eyebrow">Judgment that compounds</div>
          <h2>It learns what can wait, for you.</h2>
          <p className="lp-body">
            Every call you make teaches it. After a few weeks it knows your people, your projects and how you write.
            That judgment is yours, and it&apos;s what makes going offline safe.
          </p>
          <p className="lp-record">
            Last 30 days: <b>61h offline</b> · <b>94%</b> of interrupts you agreed with · <b>0 misses</b>
          </p>
        </div>
        <div className="lp-know" aria-hidden>
          <div className="lp-know-h">What I know about you</div>
          <div className="lp-know-g">Always tell me</div>
          <div className="lp-rule">Anything from my kids&apos; school</div>
          <div className="lp-rule">Dana&apos;s asks with a deadline</div>
          <div className="lp-know-g">Keep out</div>
          <div className="lp-rule">Newsletters and receipts</div>
          <div className="lp-rule">Linear status changes</div>
          <div className="lp-know-g">How I write</div>
          <div className="lp-rule">Short, warm, no exclamation marks</div>
          <div className="lp-teach">
            <span>Was that interrupt worth it?</span>
            <div><em>Glad you told me</em><em>Could have waited</em></div>
          </div>
        </div>
      </section>

      {/* 6. Built on Claude */}
      <section className="lp-wrap lp-claude">
        <div className="lp-eyebrow">Built on Claude</div>
        <h2>No new integrations. It uses your Claude connectors.</h2>
        <div className="lp-flow" aria-hidden>
          <div className="lp-chips">
            {["Gmail", "Slack", "Google Calendar", "Notion", "Linear", "Sunsama", "Claude Code"].map((c) => <span key={c}>{c}</span>)}
          </div>
          <div className="lp-arrow" />
          <div className="lp-hub"><img src="/icon-192.png" alt="" width={40} height={40} />Brief Me</div>
          <div className="lp-arrow" />
          <div className="lp-chips dest"><span>Your lock screen</span><span>Your ears</span><span>Claude</span></div>
        </div>
        <p className="lp-body">
          If Claude can reach it, Brief Me can watch it. Triage in the app or right in Claude. When one of your agents is
          blocked on you, it waits for the right moment like everything else. Brief Me never sends anything on its own.
        </p>
      </section>

      {/* 7. Close */}
      <section className="lp-close" id="join">
        <div className="lp-wrap">
          <h2>Go offline. Nothing important slips.</h2>
          <p className="lp-body">We&apos;re letting people in a few at a time.</p>
          <Waitlist id="bottom" />
        </div>
      </section>

      <footer className="lp-wrap lp-foot">
        <span>Brief Me</span>
        <a href={APP}>Sign in</a>
      </footer>
    </div>
  );
}
