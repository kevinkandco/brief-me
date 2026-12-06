# Brief Me iPhone widget (Scriptable)

`BriefMeWidget.js` runs in [Scriptable](https://scriptable.app). It reads `/api/pulse` and shows a calm state
(no counts): **All calm**, **Worth a look**, **Needs you now**, or **Your brief is in** for a few hours after a brief is written.
The Brief Me signal tile lights its one dot when something's worth a look.

Sizes: lock screen rectangular, circular, inline; home screen small and medium (medium adds today's check-in heartbeat).
Tap opens `/brief` for a fresh brief, `/triage` when something waits, `/` otherwise.

Preview without a phone: `node ios/preview/build.js ios/BriefMeWidget.js /tmp/p.html` and open it in a browser
(it shims just enough of the Scriptable API to render every size and state).

## Tell Brief Me something (capture)

Three ways to save something to remember, without opening the app:

1. **A capture widget.** Add a second Scriptable widget (a lock screen circle works well), pick this script, and set its **Parameter** to `capture`. Tapping it opens "Tell Brief Me".
2. **Run the script** in Scriptable and choose *Tell Brief Me something*.
3. **Siri.** Make a Shortcut: *Dictate Text* → *Run Script* (BriefMeWidget, pass the dictated text as input). Say "Hey Siri, tell Brief Me" and speak.

Whatever you say goes to `/api/capture`. On the next check Brief Me reads around it (prep, knock-on effects), files it in your task tool if you use one, and brings it back at the right moment with a reason. No list screen.
