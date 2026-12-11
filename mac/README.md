# Brief Me for Mac

A menu bar app for Kevin. It wraps the web app in a floating panel and floats an interrupt card when something breaks through.

- Click ◐ in the menu bar to show or hide Brief Me. The number next to it is how many things need you.
- It's a normal window: drag the edges to resize, green button to zoom, ⌘W to close, ⌘R to reload. It remembers its size and place, and shows in the Dock while it's open. Closing it keeps Brief Me watching from the menu bar.
- ⌃⌥B from any app brings Brief Me up (press it again to tuck it away). Inside, the web app's keys work too: press ? for the list.
- Option-click (or right-click) for Focus and Quit.
- When something breaks through, a dark glass card slides in at the top right with what it is and why. Click it (or Open) to go to the item, where you grade the call; Later dismisses it.
- Links to Gmail, Slack and Notion open in your browser.
- Signing in: the first time, tap Continue with Google. It finishes in your browser, then hands you back to the app (it asks to open Brief Me once). You stay signed in for a year.

Build once on your Mac (needs Xcode command line tools: `xcode-select --install`):

    cd mac && ./build.sh && open "Brief Me.app"

To start it at login: System Settings → General → Login Items → add Brief Me.

## Claude Code on this Mac

Brief Me can hear your local Claude Code sessions (terminal, IDE and the desktop app's Code tab) as they happen: when you ask for something it shows under Waiting on others, when Claude asks you a question or needs a permission it shows under Needs you, and when it finishes it moves to Handled as "Claude finished".

Run once, with the token shown in Brief Me → What I know → Claude:

    mac/claude-hooks.sh <token>

It adds HTTP hooks to `~/.claude/settings.json` (a backup is saved next to it) and leaves your other settings alone. Remove with `mac/claude-hooks.sh --remove`.
