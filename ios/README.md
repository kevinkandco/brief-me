# Brief Me iPhone widget (Scriptable)

`BriefMeWidget.js` runs in [Scriptable](https://scriptable.app). It reads `/api/pulse` and shows a calm state
(no counts): **All calm**, **Worth a look**, **Needs you now**, or **Your brief is in** for a few hours after a brief is written.
The Brief Me signal tile lights its one dot when something's worth a look.

Sizes: lock screen rectangular, circular, inline; home screen small and medium (medium adds today's check-in heartbeat).
Tap opens `/brief` for a fresh brief, `/triage` when something waits, `/` otherwise.

Preview without a phone: `node ios/preview/build.js ios/BriefMeWidget.js /tmp/p.html` and open it in a browser
(it shims just enough of the Scriptable API to render every size and state).
