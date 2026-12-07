import type { Metadata } from "next";
import "./landing.css";
import { Waitlist } from "./parts";
import { LOGOS } from "./logos";

const APP = "https://hey.brief-me.app";

export const metadata: Metadata = {
  metadataBase: new URL("https://brief-me.app"),
  title: "Brief Me · Close Slack. We'll tell you if anything's on fire.",
  description:
    "Brief Me watches your work tools and your AI agents. It learns from the AI you already use, and only brings you what needs you.",
  openGraph: {
    title: "Close Slack. We'll tell you if anything's on fire.",
    description: "Brief Me watches your work tools and your AI agents, and only brings you what needs you.",
    url: "https://brief-me.app",
    siteName: "Brief Me",
    images: [{ url: "/icon-512.png", width: 512, height: 512 }],
  },
};

function SlackMark() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <rect x="7" y="2" width="3.6" height="20" rx="1.8" />
      <rect x="13.4" y="2" width="3.6" height="20" rx="1.8" />
      <rect x="2" y="7" width="20" height="3.6" rx="1.8" />
      <rect x="2" y="13.4" width="20" height="3.6" rx="1.8" />
    </svg>
  );
}
function Logo({ name }: { name: string }) {
  if (name === "Slack") return <SlackMark />;
  const l = LOGOS.find((x) => x.name === name);
  return l ? <svg viewBox="0 0 24 24" aria-hidden><path d={l.d} /></svg> : null;
}
const MARQUEE = ["Gmail", "Slack", "Google Calendar", "Notion", "Linear", "Claude", "GitHub", "Google Drive", "Figma", "Zoom", "Asana", "HubSpot"];

/* One afternoon's feed, trimmed. */
const FEED: [string, string, string][] = [
  ["Slack", "#growth", "anyone have the Q4 deck?"],
  ["Gmail", "Uber", "Your Tuesday receipt"],
  ["Google Calendar", "Dana", "Moved Thursday sync to 3:30"],
  ["Linear", "Linear", "4 issues moved to In review"],
  ["Slack", "Maya", "can you look at this when you get a sec"],
  ["Claude", "Claude Code", "Finished: fix sign-in redirect"],
  ["Gmail", "The Download", "AI agents edition"],
  ["Notion", "Sam", "Edited the roadmap page"],
  ["GitHub", "GitHub", "PR #41: all checks passed"],
  ["Slack", "#random", "lunch?"],
];

/* 214 pings across 8 AM to 6 PM, deterministic. */
function pings(n: number) {
  const out: number[] = [];
  let s = 7;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280), s / 233280);
  for (let i = 0; i < n; i++) out.push(Math.min(99.5, Math.max(0.5, ((rnd() + rnd() + rnd()) / 3) * 120 - 10)));
  return out;
}
const pct = (h: number, m = 0) => ((h - 8 + m / 60) / 10) * 100;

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
          <a href="#how">How it decides</a>
          <a href={APP}>Sign in</a>
          <a className="lp-navcta" href="#join">Join the waitlist</a>
        </nav>
      </header>

      {/* Hero */}
      <section className="lp-wrap lp-hero">
        <div className="lp-hero-copy">
          <h1>
            Close Slack. <span>We&apos;ll tell you if anything&apos;s on fire.</span>
          </h1>
          <p className="lp-lede">
            Brief Me watches your work tools and your AI agents for you. It learns from the AI you already use, so it
            knows your people and projects from day one. Most things wait for your next brief. The few that can&apos;t, it
            brings to you.
          </p>
          <Waitlist id="top" />
          <div className="lp-logos" aria-label="Works with Gmail, Slack, Google Calendar, Notion, Linear, Claude, GitHub and more">
            <div className="lp-logos-track">
              {[...MARQUEE, ...MARQUEE].map((n, i) => (
                <span key={i} title={n}><Logo name={n} /></span>
              ))}
            </div>
          </div>
        </div>

        <div className="lp-feed" aria-hidden>
          <div className="lp-feed-h"><span>This afternoon</span><span>214 came in</span></div>
          <div className="lp-feed-win">
            <ul className="lp-feed-list">
              {[...FEED, ...FEED].map(([src, who, what], i) => (
                <li key={i}>
                  <i><Logo name={src} /></i>
                  <b>{who}</b>
                  <span>{what}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="lp-hit">
            <div className="lp-hit-tag">Needs you now</div>
            <p>Acme&apos;s renewal: legal needs your signature by 3 PM, or the $84k contract lapses.</p>
            <small>Why now: it&apos;s due in 40 minutes, and you told me renewals come first.</small>
          </div>
          <div className="lp-feed-f">The other 213 can wait. Next brief at 4:30.</div>
        </div>
      </section>

      {/* How it decides */}
      <section className="lp-how" id="how">
        <div className="lp-wrap">
          <div className="lp-eyebrow">How it decides</div>
          <h2>Every message gets one question. Does this need you, and when?</h2>
          <ol className="lp-steps">
            <li>
              <span>01</span>
              <h3>It starts with what your AI knows</h3>
              <p>Your Claude memory already has your role, your people and your projects. Brief Me reads it (with your OK), so it doesn&apos;t start from zero.</p>
            </li>
            <li>
              <span>02</span>
              <h3>It reads each message against that</h3>
              <p>It looks at who sent it, what it&apos;s about, any deadline, and what&apos;s on your calendar right now.</p>
            </li>
            <li>
              <span>03</span>
              <h3>It picks the moment</h3>
              <p>Right now, your next brief, or never. Each call comes with one line on why, so you can check its work.</p>
            </li>
          </ol>
          <div className="lp-outs">
            <div className="now"><b>1</b><div><h3>Told you right away</h3><p>The Acme contract, 40 minutes before it lapsed.</p></div></div>
            <div><b>3</b><div><h3>Saved for your 4:30 brief</h3><p>Maya&apos;s Q1 comments, Dana&apos;s moved sync and an @mention. One reply drafted.</p></div></div>
            <div className="quiet"><b>210</b><div><h3>Handled</h3><p>Newsletters, receipts and status updates, filed with a label.</p></div></div>
          </div>
        </div>
      </section>

      {/* Your day */}
      <section className="lp-wrap lp-day">
        <div className="lp-eyebrow">Your day</div>
        <h2>Same 214 messages. You looked 4 times.</h2>
        <div className="lp-tl">
          <div className="lp-tl-row">
            <div className="lp-tl-lbl">Without Brief Me<small>214 times</small></div>
            <div className="lp-tl-track"><div>
              {ticks.map((x, i) => (
                <i key={i} className="lp-tick" style={{ left: `${x}%`, height: `${12 + ((i * 37) % 26)}px` }} />
              ))}
            </div></div>
          </div>
          <div className="lp-tl-row">
            <div className="lp-tl-lbl">With Brief Me<small>4 times</small></div>
            <div className="lp-tl-track"><div>
              <span className="lp-mark" style={{ left: `${pct(9)}%` }}><i />9:00 brief</span>
              <span className="lp-mark" style={{ left: `${pct(12, 30)}%` }}><i />12:30 brief</span>
              <span className="lp-mark now" style={{ left: `${pct(14, 20)}%` }}><i />2:20 Acme</span>
              <span className="lp-mark" style={{ left: `${pct(16, 30)}%` }}><i />4:30 brief</span>
            </div></div>
          </div>
          <div className="lp-tl-axis">
            <span />
            <div>{["8 AM", "10", "12 PM", "2", "4", "6 PM"].map((t) => <span key={t}>{t}</span>)}</div>
          </div>
        </div>
      </section>

      {/* Three ways it talks to you */}
      <section className="lp-wrap lp-ways">
        <div className="lp-ways-copy">
          <div className="lp-eyebrow">What you see</div>
          <h2>Three ways it talks to you.</h2>
          <ol className="lp-ways-list">
            <li className="w1"><b>A ping, rarely</b><span>It always says why. If it was wrong, tap once and it learns.</span></li>
            <li className="w2"><b>A brief, when you choose</b><span>Listen on a walk or skim it in a minute. Replies come drafted.</span></li>
            <li className="w3"><b>A recap, when you&apos;re back</b><span>What came in, and what Brief Me did with it. (Mostly, it filed newsletters.)</span></li>
          </ol>
        </div>
        <div className="lp-stage" aria-hidden>
          <div className="lp-scene s1">
            <div className="lp-mini-notif">
              <div className="lp-notif-top"><b>Brief Me</b><span>now</span></div>
              <div className="lp-notif-t">Acme&apos;s renewal: legal needs your signature by 3 PM.</div>
              <div className="lp-notif-why">Why now: due in 40 minutes. Renewals come first.</div>
            </div>
          </div>
          <div className="lp-scene s2">
            <div className="lp-player">
              <div className="lp-play"><svg viewBox="0 0 24 24" width="18" height="18"><path d="M8 5v14l11-7z" fill="currentColor" /></svg></div>
              <div className="lp-player-main">
                <b>Your 4:30 brief</b>
                <div className="lp-wave">{Array.from({ length: 30 }, (_, i) => <i key={i} style={{ height: `${5 + ((i * 53) % 17)}px` }} className={i < 10 ? "on" : ""} />)}</div>
              </div>
              <span className="lp-dur">4:12</span>
            </div>
            <ul className="lp-chapters">
              <li><span>Needs you</span><b>2</b></li>
              <li><span>Waiting on others</span><b>3</b></li>
              <li><span>Handled</span><b>12</b></li>
            </ul>
          </div>
          <div className="lp-scene s3">
            <div className="lp-eyebrow">While you were in meetings</div>
            <div className="lp-receipt-h">214 came in. 1 needed you.</div>
            <div className="lp-receipt-n">
              <div><b>214</b>watched</div>
              <div><b>1</b>ping</div>
              <div><b>0</b>missed</div>
            </div>
          </div>
        </div>
      </section>

      {/* Your agents */}
      <section className="lp-wrap lp-agents">
        <div className="lp-eyebrow">Your AI agents</div>
        <h2>Your agents report everything. Brief Me tells you the one thing that needs you.</h2>
        <div className="lp-ag-grid">
          <div className="lp-ag-log">
            <div className="lp-col-h2">What your agents did today · 9</div>
            <ul>
              <li><b>Claude Code</b><span>Finished: fix sign-in redirect</span></li>
              <li><b>Codex</b><span>Opened PR #41, tests passing</span></li>
              <li><b>Claude</b><span>Summarized 14 comments on the Q1 plan</span></li>
              <li className="hit"><b>Claude Code</b><span>Waiting on you: drop the legacy_users column?</span></li>
              <li><b>Cloud agent</b><span>Drafted 3 replies</span></li>
              <li><b>Claude Code</b><span>Refactored billing tests</span></li>
              <li><b>Codex</b><span>Updated 6 dependencies</span></li>
              <li><b>Claude</b><span>Researched venues for the offsite</span></li>
              <li><b>Cloud agent</b><span>Filed 22 receipts</span></li>
            </ul>
          </div>
          <div className="lp-arrow" aria-hidden />
          <div className="lp-ag-out">
            <div className="lp-col-h2">What needs you · 1</div>
            <div className="lp-ag-card">
              <div className="lp-hit-tag">Before 2 PM</div>
              <p>Claude Code needs a yes before it drops the <code>legacy_users</code> column. It&apos;s holding up today&apos;s billing release.</p>
              <small>The other 8 are done. You&apos;ll see them in your next brief.</small>
            </div>
          </div>
        </div>
        <p className="lp-body">
          Claude Code, Codex and your other agents take on more work every month. Someone has to read all those updates.
          Brief Me does, and you hear about the part that needs you.
        </p>
      </section>

      {/* Built on your AI */}
      <section className="lp-wrap lp-learn">
        <div className="lp-learn-copy">
          <div className="lp-eyebrow">Built on your AI</div>
          <h2>It builds on what your AI already knows about you.</h2>
          <p className="lp-body">
            You&apos;ve spent months teaching Claude about your work. Brief Me starts there. Every ping you act on, or wave
            off, teaches it a little more. When the models get better, so does Brief Me.
          </p>
          <p className="lp-body lp-aside">(You don&apos;t have to train another assistant from scratch. Once was enough.)</p>
          <p className="lp-record">
            Last 30 days: <b>1 ping a day</b> on average · <b>94%</b> you agreed with · <b>0 misses</b>
          </p>
        </div>
        <div className="lp-know" aria-hidden>
          <div className="lp-know-g">From your Claude memory</div>
          <div className="lp-rule">Runs growth at a 12-person startup</div>
          <div className="lp-rule">Dana is my co-founder</div>
          <div className="lp-rule">Acme is our biggest customer</div>
          <div className="lp-rule">Short, warm emails. No exclamation marks.</div>
          <div className="lp-know-plus">+ Learned by Brief Me this month</div>
          <div className="lp-rule new">Renewals: tell me right away</div>
          <div className="lp-rule new">Linear status changes: keep out</div>
          <div className="lp-rule new">Anything from the kids&apos; school: always</div>
        </div>
      </section>

      {/* Where it fits */}
      <section className="lp-wrap lp-isnt">
        <div className="lp-eyebrow">Where it fits</div>
        <h2>One less thing to check.</h2>
        <div className="lp-isnt-grid">
          <div>
            <h3>Keep your to-do app</h3>
            <p>Brief Me reads Sunsama, Notion or Todoist for context. It won&apos;t hand you a new list to manage.</p>
          </div>
          <div>
            <h3>Your inbox gets quiet</h3>
            <p>When Brief Me is quiet, nothing needs you. You can close the tab.</p>
          </div>
          <div>
            <h3>Your AI gets more useful</h3>
            <p>Brief Me runs on Claude and the connectors you&apos;ve already set up. It uses them to decide when to bother you.</p>
          </div>
        </div>
      </section>

      {/* Close */}
      <section className="lp-close" id="join">
        <div className="lp-wrap">
          <h2>Close a few tabs. We&apos;ll keep watch.</h2>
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
