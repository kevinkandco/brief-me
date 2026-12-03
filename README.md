# Brief Me

Go offline. Brief Me keeps watch, interrupts you only for what truly needs you, and briefs you on the rest.

This is the shadow-mode test build. It's deliberately thin: **Claude does the reading and the judgment** using the connectors the user already has (Gmail, Slack, Calendar, Asana, Granola…). This app only holds state and shows it.

```
Claude (scheduled task + brief-me skill)
  ├─ reads the user's connectors
  └─ calls the Brief Me MCP server  ──►  Postgres (Supabase)  ◄──  web app (Today · Away · What matters)
                                         loops, briefs, events, profile
```

- **Loops**: everything that costs the user if dropped (you owe, they owe, prep, FYI), with a lifecycle.
- **Judgment profile**: plain-language rules the agent reads every run. User-editable.
- **Events**: every interrupt call, draft and handled item, with the user's right/wrong grade. This is the outcome log and the future replay-eval set. Every event records which model made it.
- **Shadow mode** (default for 14 days): `notify` logs a would-interrupt instead of pushing, so trust is earned before it can interrupt.

Models: whatever model the user's Claude runs. When a better model ships, the product improves with no code change; replaying graded events tells you whether it actually did.

## Pieces

| Path | What |
| --- | --- |
| `app/k/[key]/[transport]/route.ts` | MCP server (streamable HTTP). Connector URL: `https://<host>/k/<BRIEFME_KEY>/mcp` |
| `lib/mcp.ts` | Tools: `get_state`, `find_similar_calls`, `upsert_loops`, `close_loops`, `log_event`, `notify`, `post_brief`, `mark_run`, `open_loops` |
| `app/page.tsx` | Today: brief, audio, needs you, waiting on others, handled |
| `app/away/page.tsx` | Away: go offline, grade interrupt calls, report misses |
| `app/settings/page.tsx` | What matters: judgment profile, shadow mode, cooldown |
| `skill/brief-me/SKILL.md` | The Claude skill that runs Brief Me |
| `supabase/migrations` | Schema. The app connects as its own `briefme_app` role through the Supabase pooler |

## Environment

See `.env.example`. Required: `DATABASE_URL`, `BRIEFME_KEY`. Optional: `ELEVENLABS_API_KEY` (+ `ELEVENLABS_VOICE_ID`) for audio, `NTFY_TOPIC` for phone push once shadow mode is off, `PUBLIC_BASE_URL`.

## Run

```
npm install
npm run dev
```
