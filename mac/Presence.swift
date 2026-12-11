// Notices when Kevin leaves the Mac, so he never has to start a mode to step away (Paper "Keep Claude going", Dec 11).
// Screen locked, or no keyboard or mouse for 10 minutes: tell Brief Me he's away (it saves his place, Focus becomes
// Away, and Claude Code work already running keeps going). Unlocked or active again: tell it he's back.
// While he's away and Claude Code is working here, keep the Mac from idle-sleeping so the work doesn't pause.
import AppKit
import IOKit.pwr_mgt

final class Presence {
    static let shared = Presence()
    let leaveAfter: TimeInterval = 10 * 60
    var lockedAt: Date?
    var away = false
    var timer: Timer?
    var assertion: IOPMAssertionID = 0
    var holding = false

    func start() {
        let d = DistributedNotificationCenter.default()
        d.addObserver(forName: .init("com.apple.screenIsLocked"), object: nil, queue: .main) { [weak self] _ in self?.locked() }
        d.addObserver(forName: .init("com.apple.screenIsUnlocked"), object: nil, queue: .main) { [weak self] _ in self?.unlocked() }
        NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { [weak self] _ in self?.tick() }
        timer = Timer.scheduledTimer(withTimeInterval: 60, repeats: true) { [weak self] _ in self?.tick() }
    }

    func locked() {
        lockedAt = Date()
        send("check")  // is Claude working? then keep the Mac awake from the start
    }
    func unlocked() {
        lockedAt = nil
        if away { away = false; send("back") }
        release()
    }

    /// Seconds since the last keyboard or mouse input.
    var idle: TimeInterval {
        let any = CGEventType(rawValue: ~0)!
        return CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: any)
    }

    func tick() {
        let gone = (lockedAt.map { Date().timeIntervalSince($0) >= leaveAfter } ?? false) || idle >= leaveAfter
        if gone && !away { away = true; send("away") }
        else if !gone && away && lockedAt == nil { away = false; send("back"); release() }
        else if away || lockedAt != nil { send("check") }
    }

    func send(_ state: String) {
        guard let c = Agents.creds() else { return }
        let base = c.url.replacingOccurrences(of: "/api/claude-hook", with: "")
        guard let u = URL(string: base + "/api/presence"), let d = try? JSONSerialization.data(withJSONObject: ["state": state]) else { return }
        var r = URLRequest(url: u); r.httpMethod = "POST"; r.httpBody = d; r.timeoutInterval = 15
        r.setValue("application/json", forHTTPHeaderField: "content-type"); r.setValue(c.token, forHTTPHeaderField: "x-hook-token")
        URLSession.shared.dataTask(with: r) { data, _, _ in
            guard let data, let j = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
            let working = j["claude_working"] as? Bool ?? false
            DispatchQueue.main.async { working && (self.away || self.lockedAt != nil) ? self.hold() : self.release() }
        }.resume()
    }

    // The display can sleep; the Mac itself stays up while Claude works. A closed MacBook lid still sleeps.
    func hold() {
        guard !holding else { return }
        holding = IOPMAssertionCreateWithName(kIOPMAssertPreventUserIdleSystemSleep as CFString, IOPMAssertionLevel(kIOPMAssertionLevelOn),
                                              "Claude Code is working while you're away" as CFString, &assertion) == kIOReturnSuccess
    }
    func release() {
        guard holding else { return }
        IOPMAssertionRelease(assertion)
        holding = false
    }
}
