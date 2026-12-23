import type { Metadata } from "next";
import "./landing.css";
import { LiveBrief, Scanner, Waitlist } from "./parts";
import { Logo } from "./icons";

const APP = "https://hey.brief-me.app";

export const metadata: Metadata = {
  metadataBase: new URL("https://brief-me.app"),
  title: "Brief Me · Close every tab. We'll tell you if anything's on fire.",
  description:
    "Brief Me watches Slack, email, your calendar and your AI agents. It learns from the AI you already use, and only brings you what needs you.",
  openGraph: {
    title: "Close every tab. We'll tell you if anything's on fire.",
    description: "Brief Me watches your work tools and your AI agents, and only brings you what needs you.",
    url: "https://brief-me.app",
    siteName: "Brief Me",
    images: [{ url: "/icon-512.png", width: 512, height: 512 }],
  },
};

const MARQUEE = ["Gmail", "Slack", "Google Calendar", "Notion", "Linear", "Claude", "GitHub", "Google Drive", "Figma", "Zoom", "Asana", "HubSpot"];

const BADGES: [string, number][] = [["Gmail", 128], ["Slack", 47], ["Google Calendar", 6], ["Linear", 12], ["Notion", 9], ["Asana", 14], ["GitHub", 21], ["Claude", 3]];

export default function Landing() {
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
            Close every tab. <span>We&apos;ll tell you if anything&apos;s on fire.</span>
          </h1>
          <p className="lp-lede">
            Slack, email, your calendar, your AI agents. Brief Me watches all of it for you. It learns from the AI you already use, so it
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

        <Scanner />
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
              <h3>It reads each message against your people and projects</h3>
              <p>Who sent it, what it&apos;s about, any deadline, and what&apos;s on your calendar right now.</p>
            </li>
            <li>
              <span>03</span>
              <h3>It gets the timing right</h3>
              <p>So you always know what to tackle, and when. Right now, your next brief, or never. Each call comes with one line on why, so you can check its work.</p>
            </li>
          </ol>
          <div className="lp-outs">
            <div className="now"><b>1</b><div><h3>Told you right away</h3><p>The Acme contract, 40 minutes before it lapsed.</p></div></div>
            <div><b>3</b><div><h3>Saved for your 4:30 brief</h3><p>Maya&apos;s Q1 comments, Dana&apos;s moved sync and an @mention. One reply drafted.</p></div></div>
            <div className="quiet"><b>210</b><div><h3>Handled</h3><p>Newsletters, receipts and status updates, filed with a label.</p></div></div>
          </div>
        </div>
      </section>

      {/* Your brief */}
      <section className="lp-wrap lp-brief-sec-wrap">
        <div className="lp-brief-copy">
          <div className="lp-eyebrow">Your brief</div>
          <h2>You won&apos;t miss what matters at work. So you can stop checking at dinner.</h2>
          <p className="lp-body">
            Everything Brief Me finds goes into one brief that updates all day. Open it when you&apos;re ready. Skim it in
            a minute, or have it read to you on a walk. Replies come drafted. The rest of the time, you can be where you
            are.
          </p>
          <ul className="lp-notes">
            <li><b>A ping, rarely</b><span>Only when something can&apos;t wait. It says why, and if it was wrong, tap once and it learns.</span></li>
            <li><b>Back from a meeting?</b><span>The brief starts with what changed while you were gone. (Mostly, it filed newsletters.)</span></li>
          </ul>
        </div>
        <LiveBrief />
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
          <h2>It starts with what your AI knows. Then it keeps learning.</h2>
          <p className="lp-body">
            You&apos;ve spent months teaching Claude about your work. Brief Me starts there. Every ping you act on, or wave
            off, teaches it a little more. When the models get better, so does Brief Me.
          </p>
          <p className="lp-body">
            It works inside your AI too. Ask Claude &ldquo;what needs me?&rdquo; and you get the same answer, and can
            act on it right there.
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
          <div className="lp-know-plus">In Claude</div>
          <div className="lp-chat">
            <div className="me">what needs me?</div>
            <div className="bm">One thing: Acme&apos;s renewal needs your signature by 3 PM. Want me to open the doc?</div>
          </div>
        </div>
      </section>

      {/* Where it fits */}
      <section className="lp-wrap lp-isnt">
        <div className="lp-eyebrow">Where it fits</div>
        <h2>One less thing to check.</h2>
        <div className="lp-badges" aria-hidden>
          <div className="lp-badges-row">
            <div className="lp-badges-lbl">Today<b>240 unread</b></div>
            <div className="lp-apps">
              {BADGES.map(([n, c]) => (
                <span key={n} className="lp-app"><Logo name={n} /><em>{c}</em></span>
              ))}
            </div>
          </div>
          <div className="lp-badges-row after">
            <div className="lp-badges-lbl">With Brief Me<b>1 that matters</b></div>
            <div className="lp-apps">
              {BADGES.map(([n]) => (
                <span key={n} className="lp-app"><Logo name={n} /></span>
              ))}
              <span className="lp-app bm"><img src="/icon-192.png" alt="" /><em>1</em></span>
            </div>
          </div>
        </div>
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
          <h2>Go do your work. We&apos;ll keep watch.</h2>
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
