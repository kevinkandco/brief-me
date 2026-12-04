# Brief Me for Mac

A menu bar app for Kevin. It wraps the web app in a floating panel and floats an interrupt card when something breaks through.

- Click ◐ in the menu bar to show or hide Brief Me. The number next to it is how many things need you.
- Option-click (or right-click) for Focus and Quit.
- When the check-in interrupts you, a card floats in the top-right corner with why. Open takes you to the interrupt card, where you grade it.
- Links to Gmail, Slack and Notion open in your browser.

Build once on your Mac (needs Xcode command line tools: `xcode-select --install`):

    cd mac && ./build.sh && open "Brief Me.app"

To start it at login: System Settings → General → Login Items → add Brief Me.
