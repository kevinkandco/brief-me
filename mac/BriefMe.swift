// Brief Me for Mac: a menu bar app that wraps the web app and floats interrupt cards.
// Build with ./build.sh (needs Xcode command line tools: xcode-select --install).
import AppKit
import WebKit

let BASE = ProcessInfo.processInfo.environment["BRIEFME_URL"] ?? "https://hey.brief-me.app"
// Hosts that are Brief Me itself (the old vercel.app address redirects to BASE).
let OWN_HOSTS: Set<String> = [URL(string: BASE)?.host ?? "", "hey.brief-me.app", "brief-me-beige.vercel.app"]

final class App: NSObject, NSApplicationDelegate, WKNavigationDelegate {
    var status: NSStatusItem!
    var panel: NSPanel!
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

        // The main window: a floating panel that stays above other windows and keeps its sign-in between launches.
        panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 440, height: 720),
                        styleMask: [.titled, .closable, .resizable, .fullSizeContentView, .nonactivatingPanel],
                        backing: .buffered, defer: false)
        panel.titleVisibility = .hidden
        panel.titlebarAppearsTransparent = true
        panel.isFloatingPanel = true
        panel.level = .floating
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        panel.isReleasedWhenClosed = false
        let cfg = WKWebViewConfiguration()
        cfg.websiteDataStore = .default()
        web = WKWebView(frame: panel.contentView!.bounds, configuration: cfg)
        web.autoresizingMask = [.width, .height]
        web.navigationDelegate = self
        panel.contentView!.addSubview(web)
        web.load(URLRequest(url: URL(string: BASE)!))

        let menu = NSMenu()
        menu.addItem(withTitle: "Open Brief Me", action: #selector(show), keyEquivalent: "b").target = self
        menu.addItem(withTitle: "Focus for an hour", action: #selector(focusHour), keyEquivalent: "").target = self
        menu.addItem(withTitle: "Connect Claude Code and Codex…", action: #selector(connectAgents), keyEquivalent: "").target = self
        menu.addItem(withTitle: "Disconnect Claude Code and Codex", action: #selector(disconnectAgents), keyEquivalent: "").target = self
        menu.addItem(.separator())
        menu.addItem(withTitle: "Quit", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        status.menu = nil
        self.menu = menu

        poll()
        timer = Timer.scheduledTimer(withTimeInterval: 60, repeats: true) { [weak self] _ in self?.poll() }
    }
    var menu: NSMenu!

    @objc func toggle() {
        if NSApp.currentEvent?.type == .rightMouseUp || NSApp.currentEvent?.modifierFlags.contains(.option) == true {
            status.menu = menu; status.button?.performClick(nil); status.menu = nil; return
        }
        panel.isVisible ? panel.orderOut(nil) : show()
    }

    @objc func show() { place(panel, width: 440, height: 720); panel.makeKeyAndOrderFront(nil); NSApp.activate(ignoringOtherApps: true) }
    func open(_ path: String) { web.load(URLRequest(url: URL(string: BASE + path)!)); show() }
    @objc func focusHour() { open("/away") }

    func place(_ p: NSPanel, width: CGFloat, height: CGFloat, top: CGFloat = 8) {
        guard let screen = NSScreen.main?.visibleFrame else { return }
        p.setFrame(NSRect(x: screen.maxX - width - 12, y: screen.maxY - height - top, width: width, height: height), display: true)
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

    func float(summary: String, reason: String?, path: String) {
        card?.orderOut(nil)
        let p = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 360, height: 128), styleMask: [.nonactivatingPanel, .borderless], backing: .buffered, defer: false)
        p.level = .statusBar; p.isFloatingPanel = true; p.backgroundColor = .clear; p.hasShadow = true
        p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        let v = NSVisualEffectView(frame: p.contentView!.bounds)
        v.material = .popover; v.state = .active; v.wantsLayer = true; v.layer?.cornerRadius = 14; v.autoresizingMask = [.width, .height]
        p.contentView!.addSubview(v)
        let eye = NSTextField(labelWithString: "WHY I INTERRUPTED YOU")
        eye.font = .systemFont(ofSize: 10, weight: .bold); eye.textColor = NSColor(red: 0.83, green: 0.33, blue: 0.23, alpha: 1)
        eye.frame = NSRect(x: 16, y: 100, width: 320, height: 14)
        let t = NSTextField(wrappingLabelWithString: summary)
        t.font = .systemFont(ofSize: 14, weight: .semibold); t.frame = NSRect(x: 16, y: 56, width: 328, height: 40)
        let r = NSTextField(wrappingLabelWithString: reason ?? "")
        r.font = .systemFont(ofSize: 11.5); r.textColor = .secondaryLabelColor; r.frame = NSRect(x: 16, y: 36, width: 328, height: 18)
        let openB = NSButton(title: "Open", target: self, action: #selector(openCard)); openB.bezelStyle = .rounded; openB.keyEquivalent = "\r"
        openB.frame = NSRect(x: 264, y: 6, width: 80, height: 28)
        let laterB = NSButton(title: "Later", target: self, action: #selector(dismissCard)); laterB.bezelStyle = .rounded
        laterB.frame = NSRect(x: 184, y: 6, width: 80, height: 28)
        [eye, t, r, openB, laterB].forEach { v.addSubview($0) }
        cardPath = path
        place(p, width: 360, height: 128, top: 12)
        p.orderFrontRegardless()
        card = p
        NSSound(named: "Glass")?.play()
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
        a.informativeText = "Connect so Brief Me knows when \(tools.count > 1 ? "they start work, need you, or finish" : "it starts work, needs you, or finishes"). It treats them like a coworker: they show up under Needs you, Waiting on others and Handled. Brief Me adds hooks to their settings (with a backup) and never answers or approves anything for you."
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
    @objc func dismissCard() { card?.orderOut(nil) }
}

let app = NSApplication.shared
let delegate = App()
app.delegate = delegate
app.run()
