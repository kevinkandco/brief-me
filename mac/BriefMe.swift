// Brief Me for Mac: a menu bar app that wraps the web app and floats interrupt cards.
// Build with ./build.sh (needs Xcode command line tools: xcode-select --install).
import AppKit
import Carbon
import WebKit

let BASE = ProcessInfo.processInfo.environment["BRIEFME_URL"] ?? "https://hey.brief-me.app"
// Hosts that are Brief Me itself (the old vercel.app address redirects to BASE).
let OWN_HOSTS: Set<String> = [URL(string: BASE)?.host ?? "", "hey.brief-me.app", "brief-me-beige.vercel.app"]

final class App: NSObject, NSApplicationDelegate, WKNavigationDelegate, NSWindowDelegate {
    var status: NSStatusItem!
    var panel: NSWindow!
    var web: WKWebView!
    var card: NSPanel?
    var lastInterrupt: String? = UserDefaults.standard.string(forKey: "lastInterrupt")
    var timer: Timer?

    func applicationDidFinishLaunching(_ n: Notification) {
        NSApp.setActivationPolicy(.accessory)
        status = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        status.button?.title = "◐"
        status.button?.action = #selector(toggle)
        status.button?.target = self
        status.button?.sendAction(on: [.leftMouseUp, .rightMouseUp])

        // The main window: a normal Mac window. Resize it, zoom it, minimize it, ⌘W to close.
        // It remembers its size and place, and Brief Me shows in the Dock while it's open.
        panel = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 480, height: 780),
                         styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
                         backing: .buffered, defer: false)
        panel.title = "Brief Me"
        panel.titleVisibility = .hidden
        panel.titlebarAppearsTransparent = true
        panel.isReleasedWhenClosed = false
        panel.minSize = NSSize(width: 380, height: 520)
        panel.tabbingMode = .disallowed
        panel.backgroundColor = NSColor(name: nil) { $0.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? NSColor(red: 0.055, green: 0.071, blue: 0.078, alpha: 1) : .white }
        panel.delegate = self
        if !panel.setFrameUsingName("BriefMeMain") { placeTopRight(panel, width: 480, height: 780) }
        panel.setFrameAutosaveName("BriefMeMain")
        let cfg = WKWebViewConfiguration()
        cfg.websiteDataStore = .default()
        cfg.applicationNameForUserAgent = "BriefMeMac/1"  // lets the web app know it's inside the Mac app
        web = WKWebView(frame: panel.contentView!.bounds, configuration: cfg)
        web.autoresizingMask = [.width, .height]
        web.navigationDelegate = self
        panel.contentView!.addSubview(web)
        web.load(URLRequest(url: URL(string: BASE)!))

        let menu = NSMenu()
        // What Claude is doing on this Mac for a Brief Me hand-off (MacJobs.swift). Hidden when nothing runs.
        jobItem = NSMenuItem(title: "", action: nil, keyEquivalent: "")
        jobItem.isEnabled = false
        stopItem = NSMenuItem(title: "Stop it", action: #selector(stopJob), keyEquivalent: "")
        stopItem.target = self
        jobSep = .separator()
        [jobItem!, stopItem!, jobSep!].forEach { $0.isHidden = true; menu.addItem($0) }
        let openItem = NSMenuItem(title: "Open Brief Me", action: #selector(show), keyEquivalent: "b")
        openItem.keyEquivalentModifierMask = [.control, .option]; openItem.target = self
        menu.addItem(openItem)
        menu.addItem(withTitle: "Focus for an hour", action: #selector(focusHour), keyEquivalent: "").target = self
        menu.addItem(withTitle: "Connect Claude Code and Codex…", action: #selector(connectAgents), keyEquivalent: "").target = self
        menu.addItem(withTitle: "Disconnect Claude Code and Codex", action: #selector(disconnectAgents), keyEquivalent: "").target = self
        runItem = NSMenuItem(title: "Run hand-offs on this Mac", action: #selector(toggleRuns), keyEquivalent: "")
        runItem.target = self
        runItem.state = MacJobs.shared.enabled ? .on : .off
        menu.addItem(runItem)
        menu.addItem(.separator())
        menu.addItem(withTitle: "Quit", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        status.menu = nil
        self.menu = menu
        NSApp.mainMenu = mainMenu()

        registerHotKey()
        Presence.shared.start()  // notices when you leave the Mac (lock or 10 min idle) and when you're back
        MacJobs.shared.onChange = { [weak self] in self?.showJob() }
        MacJobs.shared.start()  // runs hand-offs Brief Me sends to this Mac, in the folder you picked
        poll()
        timer = Timer.scheduledTimer(withTimeInterval: 60, repeats: true) { [weak self] _ in self?.poll() }
    }
    var menu: NSMenu!
    var jobItem: NSMenuItem!
    var stopItem: NSMenuItem!
    var jobSep: NSMenuItem!
    var runItem: NSMenuItem!

    /// The menu's top lines while Claude works here: "Claude is working here", the task and folder, the current step.
    func showJob() {
        let j = MacJobs.shared.current
        [jobItem!, stopItem!, jobSep!].forEach { $0.isHidden = j == nil }
        guard let j else { status.button?.toolTip = nil; return }
        let folder = (j.folder as NSString).lastPathComponent
        let lines = ["Claude is working here", "\(j.title.prefix(48)) · \(folder)", MacJobs.shared.step ?? "Starting"]
        let text = NSMutableAttributedString(string: lines[0], attributes: [.font: NSFont.menuFont(ofSize: 13).bold])
        text.append(NSAttributedString(string: "\n" + lines[1...].joined(separator: "\n"), attributes: [.font: NSFont.menuFont(ofSize: 12), .foregroundColor: NSColor.secondaryLabelColor]))
        jobItem.attributedTitle = text
        status.button?.toolTip = "Claude is working on \(j.title) in \(folder)"
    }
    @objc func stopJob() { MacJobs.shared.stop() }
    @objc func toggleRuns() {
        MacJobs.shared.enabled.toggle()
        runItem.state = MacJobs.shared.enabled ? .on : .off
    }

    @objc func toggle() {
        if NSApp.currentEvent?.type == .rightMouseUp || NSApp.currentEvent?.modifierFlags.contains(.option) == true {
            status.menu = menu; status.button?.performClick(nil); status.menu = nil; return
        }
        panel.isVisible && NSApp.isActive ? panel.performClose(nil) : show()
    }

    @objc func show() {
        NSApp.setActivationPolicy(.regular)
        panel.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }
    // ⌃⌥B from any app brings Brief Me up, and hides it again if it's already in front.
    // A Carbon hot key: works system-wide without asking for Accessibility access.
    var hotKey: EventHotKeyRef?
    func registerHotKey() {
        var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { _, _, ctx in
            guard let ctx = ctx else { return noErr }
            let me = Unmanaged<App>.fromOpaque(ctx).takeUnretainedValue()
            DispatchQueue.main.async { me.summon() }
            return noErr
        }, 1, &spec, Unmanaged.passUnretained(self).toOpaque(), nil)
        let id = EventHotKeyID(signature: OSType(0x42524D45), id: 1)  // "BRME"
        RegisterEventHotKey(UInt32(kVK_ANSI_B), UInt32(controlKey | optionKey), id, GetApplicationEventTarget(), 0, &hotKey)
    }
    func summon() { panel.isVisible && NSApp.isActive && panel.isKeyWindow ? panel.performClose(nil) : show() }

    func open(_ path: String) { web.load(URLRequest(url: URL(string: BASE + path)!)); show() }
    @objc func focusHour() { open("/away") }
    @objc func reload() { web.reload() }

    // Closing the window keeps Brief Me running in the menu bar; it just leaves the Dock.
    func windowWillClose(_ n: Notification) {
        guard (n.object as? NSWindow) == panel else { return }
        DispatchQueue.main.async { NSApp.setActivationPolicy(.accessory) }
    }
    func applicationShouldHandleReopen(_ s: NSApplication, hasVisibleWindows: Bool) -> Bool { show(); return false }
    func applicationShouldTerminateAfterLastWindowClosed(_ s: NSApplication) -> Bool { false }

    func placeTopRight(_ w: NSWindow, width: CGFloat, height: CGFloat, top: CGFloat = 8) {
        guard let screen = NSScreen.main?.visibleFrame else { return }
        w.setFrame(NSRect(x: screen.maxX - width - 12, y: screen.maxY - height - top, width: width, height: height), display: true)
    }

    // The standard menus, so ⌘C/⌘V/⌘A, ⌘R, ⌘W, ⌘M and ⌘Q work like any Mac app.
    func mainMenu() -> NSMenu {
        let bar = NSMenu()
        func sub(_ title: String, _ items: [NSMenuItem]) { let m = NSMenu(title: title); items.forEach(m.addItem); let i = NSMenuItem(); i.submenu = m; bar.addItem(i) }
        func item(_ t: String, _ a: Selector?, _ k: String, _ target: AnyObject? = nil, _ mods: NSEvent.ModifierFlags = .command) -> NSMenuItem {
            let i = NSMenuItem(title: t, action: a, keyEquivalent: k); i.keyEquivalentModifierMask = mods; i.target = target; return i
        }
        sub("Brief Me", [item("Hide Brief Me", #selector(NSApplication.hide(_:)), "h"), .separator(), item("Quit Brief Me", #selector(NSApplication.terminate(_:)), "q")])
        sub("Edit", [item("Undo", Selector(("undo:")), "z"), item("Redo", Selector(("redo:")), "z", nil, [.command, .shift]), .separator(),
                     item("Cut", #selector(NSText.cut(_:)), "x"), item("Copy", #selector(NSText.copy(_:)), "c"),
                     item("Paste", #selector(NSText.paste(_:)), "v"), item("Select All", #selector(NSText.selectAll(_:)), "a")])
        sub("View", [item("Reload", #selector(reload), "r", self)])
        sub("Window", [item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"), item("Zoom", #selector(NSWindow.performZoom(_:)), ""),
                       item("Close", #selector(NSWindow.performClose(_:)), "w")])
        return bar
    }

    // Sign-in: Google won't sign in inside an app window, so do it in the default browser.
    // The browser hands back a short-lived token via briefme://pair, which signs this window in.
    func application(_ app: NSApplication, open urls: [URL]) {
        for u in urls where u.scheme == "briefme" && u.host == "pair" {
            let t = URLComponents(url: u, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "t" })?.value ?? ""
            var c = URLComponents(string: BASE + "/api/auth/pair")!
            c.queryItems = [URLQueryItem(name: "t", value: t)]
            if let url = c.url { web.load(URLRequest(url: url)); show() }
        }
    }

    // Open links to other sites (Gmail, Slack, Notion) in the default browser.
    func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let u = a.request.url, (u.host == "accounts.google.com" || u.path == "/api/auth/google") {
            NSWorkspace.shared.open(URL(string: BASE + "/api/auth/google?app=mac")!); decisionHandler(.cancel); return
        }
        if let u = a.request.url, let host = u.host, !OWN_HOSTS.contains(host), a.navigationType == .linkActivated {
            NSWorkspace.shared.open(u); decisionHandler(.cancel); return
        }
        decisionHandler(.allow)
    }

    // Every minute: update the count in the menu bar, and float a card for any new interrupt.
    func poll() {
        guard let url = URL(string: BASE + "/api/pulse") else { return }
        URLSession.shared.dataTask(with: url) { data, _, _ in
            guard let data, let j = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
            DispatchQueue.main.async {
                let needs = j["needs"] as? Int ?? 0
                self.status.button?.title = needs > 0 ? "◐ \(needs)" : "◐"
                if let i = j["interrupt"] as? [String: Any], let id = i["id"] as? String, id != self.lastInterrupt {
                    self.lastInterrupt = id
                    UserDefaults.standard.set(id, forKey: "lastInterrupt")
                    self.float(summary: i["summary"] as? String ?? "Something needs you", reason: i["reason"] as? String, path: i["path"] as? String ?? "/")
                }
            }
        }.resume()
    }

    // An interrupt, floated top-right: dark glass, the reason in plain words, Open or Later. Click anywhere on it to open.
    func float(summary: String, reason: String?, path: String) {
        card?.orderOut(nil)
        let W: CGFloat = 380
        let p = CardPanel(contentRect: NSRect(x: 0, y: 0, width: W, height: 160), styleMask: [.nonactivatingPanel, .borderless], backing: .buffered, defer: false)
        p.level = .statusBar; p.isFloatingPanel = true; p.backgroundColor = .clear; p.hasShadow = true; p.isOpaque = false
        p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        p.appearance = NSAppearance(named: .darkAqua)
        p.onClick = { [weak self] in self?.openCard() }

        let glass = NSVisualEffectView()
        glass.material = .hudWindow; glass.blendingMode = .behindWindow; glass.state = .active
        glass.wantsLayer = true; glass.layer?.cornerRadius = 18; glass.layer?.masksToBounds = true
        glass.layer?.borderWidth = 1; glass.layer?.borderColor = NSColor.white.withAlphaComponent(0.10).cgColor
        let tint = NSView(); tint.wantsLayer = true; tint.layer?.backgroundColor = NSColor(red: 0.055, green: 0.071, blue: 0.078, alpha: 0.72).cgColor

        // Header: the signal tile, "Brief Me", and when.
        let tile = NSView(); tile.wantsLayer = true; tile.layer?.cornerRadius = 6
        tile.layer?.backgroundColor = NSColor(white: 0.13, alpha: 1).cgColor
        tile.layer?.borderWidth = 1; tile.layer?.borderColor = NSColor.white.withAlphaComponent(0.14).cgColor
        let lit = NSView(frame: NSRect(x: 7.5, y: 7.5, width: 7, height: 7)); lit.wantsLayer = true; lit.layer?.cornerRadius = 3.5
        lit.layer?.backgroundColor = NSColor(red: 0.30, green: 0.86, blue: 0.55, alpha: 1).cgColor
        lit.shadow = NSShadow(); lit.layer?.shadowColor = NSColor(red: 0.30, green: 0.86, blue: 0.55, alpha: 1).cgColor; lit.layer?.shadowRadius = 4; lit.layer?.shadowOpacity = 0.8; lit.layer?.shadowOffset = .zero
        tile.addSubview(lit)
        let app = label("Brief Me", .systemFont(ofSize: 12, weight: .semibold), NSColor.white.withAlphaComponent(0.85))
        let when = label("now", .systemFont(ofSize: 12), NSColor.white.withAlphaComponent(0.45))
        let head = NSStackView(); head.setViews([tile, app], in: .leading); head.setViews([when], in: .trailing); head.spacing = 8; head.alignment = .centerY

        // The eyebrow says this broke through, in the app's mono label style.
        let dot = NSView(); dot.wantsLayer = true; dot.layer?.cornerRadius = 3; dot.layer?.backgroundColor = NSColor(red: 0.96, green: 0.55, blue: 0.36, alpha: 1).cgColor
        let eye = label("BROKE THROUGH", .monospacedSystemFont(ofSize: 10.5, weight: .medium), NSColor(red: 0.96, green: 0.62, blue: 0.45, alpha: 1))
        eye.attributedStringValue = NSAttributedString(string: "BROKE THROUGH", attributes: [.kern: 1.4, .font: eye.font!, .foregroundColor: eye.textColor!])
        let eyeRow = NSStackView(views: [dot, eye]); eyeRow.spacing = 7; eyeRow.alignment = .centerY

        let title = wrap(summary, .systemFont(ofSize: 15.5, weight: .semibold), .white, W - 40)
        var rows: [NSView] = [head, eyeRow, title]
        if let reason, !reason.isEmpty { rows.append(wrap(reason, .systemFont(ofSize: 13), NSColor.white.withAlphaComponent(0.66), W - 40)) }

        let later = Pill(title: "Later", filled: false, target: self, action: #selector(dismissCard))
        let openB = Pill(title: "Open", filled: true, target: self, action: #selector(openCard)); openB.keyEquivalent = "\r"
        let btns = NSStackView(); btns.setViews([later, openB], in: .trailing); btns.spacing = 8
        rows.append(btns)

        let stack = NSStackView(views: rows); stack.orientation = .vertical; stack.alignment = .leading; stack.spacing = 8
        stack.setCustomSpacing(14, after: head); stack.setCustomSpacing(6, after: eyeRow); stack.setCustomSpacing(16, after: rows[rows.count - 2])
        stack.edgeInsets = NSEdgeInsets(top: 14, left: 20, bottom: 16, right: 20)
        [head, btns].forEach { $0.translatesAutoresizingMaskIntoConstraints = false }

        let root = NSView()
        for v in [glass, tint, stack] as [NSView] { v.translatesAutoresizingMaskIntoConstraints = false; root.addSubview(v) }
        tint.wantsLayer = true; tint.layer?.cornerRadius = 18
        NSLayoutConstraint.activate([
            tile.widthAnchor.constraint(equalToConstant: 22), tile.heightAnchor.constraint(equalToConstant: 22),
            dot.widthAnchor.constraint(equalToConstant: 6), dot.heightAnchor.constraint(equalToConstant: 6),
            head.widthAnchor.constraint(equalToConstant: W - 40), btns.widthAnchor.constraint(equalToConstant: W - 40),
            stack.topAnchor.constraint(equalTo: root.topAnchor), stack.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: root.trailingAnchor), stack.bottomAnchor.constraint(equalTo: root.bottomAnchor),
            root.widthAnchor.constraint(equalToConstant: W),
        ])
        for v in [glass, tint] { NSLayoutConstraint.activate([v.topAnchor.constraint(equalTo: root.topAnchor), v.bottomAnchor.constraint(equalTo: root.bottomAnchor), v.leadingAnchor.constraint(equalTo: root.leadingAnchor), v.trailingAnchor.constraint(equalTo: root.trailingAnchor)]) }
        p.contentView = root
        root.layoutSubtreeIfNeeded()
        let H = ceil(root.fittingSize.height)

        cardPath = path
        guard let screen = NSScreen.main?.visibleFrame else { return }
        let end = NSRect(x: screen.maxX - W - 14, y: screen.maxY - H - 14, width: W, height: H)
        p.setFrame(end.offsetBy(dx: 24, dy: 0), display: true)
        p.alphaValue = 0
        p.orderFrontRegardless()
        NSAnimationContext.runAnimationGroup { c in c.duration = 0.28; c.timingFunction = CAMediaTimingFunction(name: .easeOut); p.animator().setFrame(end, display: true); p.animator().alphaValue = 1 }
        card = p
        NSSound(named: "Glass")?.play()
    }

    func label(_ s: String, _ f: NSFont, _ c: NSColor) -> NSTextField { let t = NSTextField(labelWithString: s); t.font = f; t.textColor = c; return t }
    func wrap(_ s: String, _ f: NSFont, _ c: NSColor, _ w: CGFloat) -> NSTextField {
        let t = NSTextField(wrappingLabelWithString: s); t.font = f; t.textColor = c; t.preferredMaxLayoutWidth = w
        t.translatesAutoresizingMaskIntoConstraints = false; t.widthAnchor.constraint(equalToConstant: w).isActive = true; return t
    }
    var cardPath = "/"

    // MARK: Claude Code and Codex on this Mac

    var offeredThisLaunch = false
    // Once the signed-in window loads, look for Claude Code and Codex and offer to connect any that aren't yet.
    func webView(_ w: WKWebView, didFinish nav: WKNavigation!) {
        guard !offeredThisLaunch, let u = w.url, OWN_HOSTS.contains(u.host ?? ""), !u.path.hasPrefix("/login") else { return }
        offeredThisLaunch = true
        DispatchQueue.global().async {
            let found = Agents.detect()
            let missing = found.filter { !Agents.isWired($0) }
            let key = "agentsDeclined:" + missing.map(\.id).joined(separator: ",")
            guard !missing.isEmpty, !UserDefaults.standard.bool(forKey: key) else { return }
            DispatchQueue.main.async { self.offerAgents(missing, declineKey: key) }
        }
    }

    @objc func connectAgents() {
        DispatchQueue.global().async {
            let found = Agents.detect()
            DispatchQueue.main.async {
                if found.isEmpty { self.say("No Claude Code or Codex here", "Brief Me looked for the claude and codex commands on this Mac and didn't find either."); return }
                self.offerAgents(found, declineKey: nil)
            }
        }
    }

    @objc func disconnectAgents() {
        Agents.unwire()
        say("Disconnected", "Brief Me removed its hooks from Claude Code and Codex. Your other settings are unchanged.")
    }

    func offerAgents(_ tools: [AgentTool], declineKey: String?) {
        let names = tools.map(\.name).joined(separator: " and ")
        let a = NSAlert()
        a.messageText = "Brief Me found \(names) on this Mac"
        a.informativeText = "Connect so Brief Me knows when \(tools.count > 1 ? "they start work, need you, or finish" : "it starts work, needs you, or finishes"). It treats them like a coworker: they show up under Needs you, Waiting on others and Handled. Brief Me adds hooks to their settings (with a backup). It never answers or approves anything by itself. When you leave the Mac, it tells Claude you stepped away so it can finish what it safely can, and your reply from Brief Me reaches the session whenever you send it."
        a.addButton(withTitle: "Connect")
        a.addButton(withTitle: "Not now")
        NSApp.activate(ignoringOtherApps: true)
        guard a.runModal() == .alertFirstButtonReturn else { if let k = declineKey { UserDefaults.standard.set(true, forKey: k) }; return }
        web.callAsyncJavaScript("const r = await fetch('/api/agents/setup', {credentials: 'include'}); return r.ok ? await r.text() : null", arguments: [:], in: nil, in: .page) { res in
            guard case .success(let v) = res, let s = v as? String, let d = s.data(using: .utf8),
                  let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
                  let token = j["token"] as? String, let url = j["url"] as? String else {
                self.say("Sign in first", "Open Brief Me, sign in, then choose Connect Claude Code and Codex from the menu."); return
            }
            var done: [String] = [], notes: [String] = []
            for t in tools {
                do {
                    if t.id == "claude" { try Agents.wireClaude(url: url, token: token); done.append(t.name) }
                    else if Agents.codexHasInlineHooks { notes.append("Codex already has hooks inside ~/.codex/config.toml, so I left it alone. Use Settings in Brief Me for the manual steps.") }
                    else { try Agents.wireCodex(url: url, token: token); done.append(t.name); notes.append("Codex asks you to trust new hooks once: run /hooks in Codex and approve the Brief Me ones.") }
                } catch { notes.append("Couldn't update \(t.name): \(error.localizedDescription)") }
            }
            if done.contains("Claude Code") { DispatchQueue.global().async { Agents.catchUpClaude(url: url, token: token) } }
            self.say(done.isEmpty ? "Nothing connected" : "Connected \(done.joined(separator: " and "))",
                     (done.isEmpty ? "" : "New sessions report to Brief Me from now on; restart any that are open. ") + notes.joined(separator: " "))
        }
    }

    func say(_ title: String, _ body: String) {
        let a = NSAlert(); a.messageText = title; a.informativeText = body; a.addButton(withTitle: "OK")
        NSApp.activate(ignoringOtherApps: true); a.runModal()
    }
    @objc func openCard() { card?.orderOut(nil); open(cardPath) }
    @objc func dismissCard() {
        guard let c = card else { return }
        NSAnimationContext.runAnimationGroup({ $0.duration = 0.18; c.animator().alphaValue = 0 }) { c.orderOut(nil) }
    }
}

/// The floating interrupt card: a click anywhere outside the buttons opens it.
final class CardPanel: NSPanel {
    var onClick: (() -> Void)?
    override var canBecomeKey: Bool { true }
    override func sendEvent(_ e: NSEvent) {
        if e.type == .leftMouseUp, let v = contentView?.hitTest(e.locationInWindow), !(v is NSButton) { onClick?(); return }
        super.sendEvent(e)
    }
}

/// A pill button in the app's style: white filled for the main action, a quiet outline for the other.
final class Pill: NSButton {
    convenience init(title: String, filled: Bool, target: AnyObject, action: Selector) {
        self.init(frame: .zero)
        self.title = title; self.target = target; self.action = action
        isBordered = false; wantsLayer = true; layer?.cornerRadius = 15
        layer?.backgroundColor = (filled ? NSColor.white : NSColor.white.withAlphaComponent(0.08)).cgColor
        layer?.borderWidth = filled ? 0 : 1; layer?.borderColor = NSColor.white.withAlphaComponent(0.16).cgColor
        attributedTitle = NSAttributedString(string: title, attributes: [
            .font: NSFont.systemFont(ofSize: 13, weight: .semibold),
            .foregroundColor: filled ? NSColor(red: 0.04, green: 0.04, blue: 0.045, alpha: 1) : NSColor.white.withAlphaComponent(0.85)])
        translatesAutoresizingMaskIntoConstraints = false
        heightAnchor.constraint(equalToConstant: 30).isActive = true
        widthAnchor.constraint(greaterThanOrEqualToConstant: filled ? 84 : 72).isActive = true
    }
    override func resetCursorRects() { addCursorRect(bounds, cursor: .pointingHand) }
}

let app = NSApplication.shared
let delegate = App()
app.delegate = delegate
app.run()

extension NSFont {
    var bold: NSFont { NSFontManager.shared.convert(self, toHaveTrait: .boldFontMask) }
}
