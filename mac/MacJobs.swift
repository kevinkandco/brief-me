// Runs Brief Me hand-offs on this Mac (Paper "Run on your Mac (Dec 14)"). Kevin picks, per project, which Mac a
// hand-off runs on, the folder Claude starts in, and the model. This app is the worker on each Mac: it tells Brief Me
// its name and the folders Claude Code has worked in here, asks for a job every 20 seconds, runs `claude -p` in that
// folder with Kevin's own sign-in, and sends the steps and the final result back. While a job runs, the Mac stays awake.
import AppKit
import Foundation
import IOKit.pwr_mgt

final class MacJobs {
    static let shared = MacJobs()

    struct Job { let id: String; let title: String; let folder: String }

    /// Shown in the menu bar menu: what Claude is doing here right now, or nil.
    private(set) var current: Job?
    private(set) var step: String?
    var onChange: (() -> Void)?

    var enabled: Bool {
        get { UserDefaults.standard.object(forKey: "runHandoffs") as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: "runHandoffs"); hello() }
    }

    private var pollTimer: Timer?
    private var helloTimer: Timer?
    private var process: Process?
    private var stopped = false
    private var assertion: IOPMAssertionID = 0
    private var holding = false
    private var claude: String?

    /// A stable id for this Mac, kept in the app's settings.
    lazy var machineId: String = {
        if let id = UserDefaults.standard.string(forKey: "machineId") { return id }
        let id = UUID().uuidString.lowercased()
        UserDefaults.standard.set(id, forKey: "machineId")
        return id
    }()
    var machineName: String { Host.current().localizedName ?? "Mac" }

    func start() {
        DispatchQueue.global().async { self.claude = Agents.find("claude") }
        hello()
        helloTimer = Timer.scheduledTimer(withTimeInterval: 5 * 60, repeats: true) { [weak self] _ in self?.hello() }
        pollTimer = Timer.scheduledTimer(withTimeInterval: 20, repeats: true) { [weak self] _ in self?.poll() }
    }

    private func base() -> (String, String)? {
        guard let c = Agents.creds() else { return nil }
        return (c.url.replacingOccurrences(of: "/api/claude-hook", with: ""), c.token)
    }

    private func request(_ path: String, method: String = "GET", body: [String: Any]? = nil, done: (([String: Any]?) -> Void)? = nil) {
        guard let (b, token) = base(), let u = URL(string: b + path) else { done?(nil); return }
        var r = URLRequest(url: u); r.httpMethod = method; r.timeoutInterval = 20
        r.setValue(token, forHTTPHeaderField: "x-hook-token")
        if let body, let d = try? JSONSerialization.data(withJSONObject: body, options: [.withoutEscapingSlashes]) {
            r.httpBody = d; r.setValue("application/json", forHTTPHeaderField: "content-type")
        }
        URLSession.shared.dataTask(with: r) { data, _, _ in
            done?(data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] })
        }.resume()
    }

    // MARK: hello

    /// The folders Claude Code has worked in on this Mac, newest first (from the session files in ~/.claude/projects).
    static func folders() -> [(path: String, at: Date)] {
        let root = Agents.home.appendingPathComponent(".claude/projects")
        let fm = FileManager.default
        guard let dirs = try? fm.contentsOfDirectory(at: root, includingPropertiesForKeys: nil) else { return [] }
        var out: [String: Date] = [:]
        for dir in dirs {
            guard let files = try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.contentModificationDateKey]) else { continue }
            let newest = files.filter { $0.pathExtension == "jsonl" }
                .compactMap { f -> (URL, Date)? in
                    guard let d = (try? f.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate else { return nil }
                    return (f, d)
                }
                .max { $0.1 < $1.1 }
            guard let (file, at) = newest, let h = try? FileHandle(forReadingFrom: file) else { continue }
            let head = String(data: h.readData(ofLength: 64_000), encoding: .utf8) ?? ""
            try? h.close()
            for line in head.split(separator: "\n") {
                guard let d = line.data(using: .utf8), let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
                      let cwd = j["cwd"] as? String, !cwd.isEmpty else { continue }
                var isDir: ObjCBool = false
                if fm.fileExists(atPath: cwd, isDirectory: &isDir), isDir.boolValue, cwd != Agents.home.path {
                    if (out[cwd] ?? .distantPast) < at { out[cwd] = at }
                }
                break
            }
        }
        return out.map { (path: $0.key, at: $0.value) }.sorted { $0.at > $1.at }.prefix(30).map { $0 }
    }

    func hello() {
        DispatchQueue.global().async {
            let iso = ISO8601DateFormatter()
            let folders = MacJobs.folders().map { ["path": $0.path, "at": iso.string(from: $0.at)] }
            self.request("/api/mac/hello", method: "POST", body: ["id": self.machineId, "name": self.machineName, "folders": folders, "runs": self.enabled])
        }
    }

    // MARK: jobs

    private func poll() {
        guard enabled, current == nil, claude != nil else { return }
        request("/api/mac/jobs?machine=\(machineId)") { j in
            guard let job = j?["job"] as? [String: Any], let id = job["id"] as? String, let prompt = job["prompt"] as? String,
                  let folder = job["folder"] as? String else { return }
            DispatchQueue.main.async {
                self.run(id: id, prompt: prompt, folder: folder, model: job["model"] as? String ?? "sonnet",
                         session: job["session"] as? String, resume: job["resume"] as? String)
            }
        }
    }

    private func report(_ id: String, _ body: [String: Any]) { request("/api/mac/jobs/\(id)", method: "POST", body: body) }

    private func run(id: String, prompt: String, folder: String, model: String, session: String?, resume: String?) {
        var isDir: ObjCBool = false
        guard let claude, FileManager.default.fileExists(atPath: folder, isDirectory: &isDir), isDir.boolValue else {
            report(id, ["event": "done", "ok": false, "error": "The folder \(folder) isn't on this Mac."])
            return
        }
        let title = prompt.components(separatedBy: "\n").dropFirst().first(where: { !$0.isEmpty }) ?? "A hand-off"
        current = Job(id: id, title: title, folder: folder)
        step = nil
        stopped = false
        holdAwake()
        onChange?()

        let p = Process()
        p.executableURL = URL(fileURLWithPath: claude)
        var args = ["-p", "--model", model == "opus" ? "opus" : "sonnet", "--output-format", "stream-json", "--verbose", "--permission-mode", "auto"]
        if let resume { args += ["--resume", resume] } else if let session { args += ["--session-id", session] }
        // Same rules as the prompt's NEVER: no pushing to main, no force pushes.
        args += ["--disallowedTools", "Bash(git push origin main*)", "Bash(git push --force*)", "Bash(git push -f*)"]
        p.arguments = args
        p.currentDirectoryURL = URL(fileURLWithPath: folder)
        // GUI apps don't get the shell's PATH: give Claude Code the usual spots so git, node and friends are found.
        var env = ProcessInfo.processInfo.environment
        let h = Agents.home.path
        env["PATH"] = [(claude as NSString).deletingLastPathComponent, "/opt/homebrew/bin", "/usr/local/bin", "\(h)/.local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin", env["PATH"] ?? ""].joined(separator: ":")
        env["BRIEFME_JOB"] = id
        p.environment = env

        let input = Pipe(), output = Pipe()
        p.standardInput = input
        p.standardOutput = output
        p.standardError = Pipe()

        let st = RunState()
        let stepRe = try? NSRegularExpression(pattern: "STEP\\s+(\\d+):\\s*(.+)")
        output.fileHandleForReading.readabilityHandler = { [weak self] fh in
            let chunk = fh.availableData
            guard !chunk.isEmpty else { return }
            st.lock.lock(); defer { st.lock.unlock() }
            st.buffer.append(chunk)
            while let nl = st.buffer.firstIndex(of: 0x0A) {
                let line = st.buffer.subdata(in: st.buffer.startIndex..<nl)
                st.buffer.removeSubrange(st.buffer.startIndex...nl)
                guard let j = try? JSONSerialization.jsonObject(with: line) as? [String: Any] else { continue }
                if let s = j["session_id"] as? String { st.sid = s }
                switch j["type"] as? String {
                case "assistant":
                    let parts = ((j["message"] as? [String: Any])?["content"] as? [[String: Any]]) ?? []
                    let text = parts.compactMap { $0["type"] as? String == "text" ? $0["text"] as? String : nil }.joined(separator: "\n")
                    let ns = text as NSString
                    if let m = stepRe?.matches(in: text, range: NSRange(location: 0, length: ns.length)).last {
                        let n = Int(ns.substring(with: m.range(at: 1))) ?? 1
                        let what = ns.substring(with: m.range(at: 2)).trimmingCharacters(in: .whitespaces)
                        if what != st.lastStep {
                            st.lastStep = what
                            self?.report(id, ["event": "progress", "text": what, "step": max(0, n - 1)])
                            DispatchQueue.main.async { self?.step = "Step \(n) · \(what)"; self?.onChange?() }
                        }
                    }
                case "result":
                    st.final = j["result"] as? String
                    st.failed = (j["is_error"] as? Bool) ?? false
                default: break
                }
            }
        }

        // Stop a run that goes on for more than two hours.
        let limit = DispatchWorkItem { [weak p] in p?.terminate() }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2 * 3600, execute: limit)

        p.terminationHandler = { [weak self] proc in
            limit.cancel()
            output.fileHandleForReading.readabilityHandler = nil
            // Read whatever is left after the last newline.
            let rest = output.fileHandleForReading.readDataToEndOfFile()
            st.lock.lock()
            st.buffer.append(rest)
            if let j = try? JSONSerialization.jsonObject(with: st.buffer) as? [String: Any], j["type"] as? String == "result" {
                st.final = j["result"] as? String; st.failed = (j["is_error"] as? Bool) ?? false
            }
            let text = st.final, bad = st.failed, session = st.sid
            st.lock.unlock()
            guard let self else { return }
            var body: [String: Any] = ["event": "done"]
            if let session { body["session_id"] = session }
            if self.stopped {
                body["ok"] = false; body["error"] = "You stopped it on the Mac."
            } else if let text, !bad, proc.terminationStatus == 0 {
                body["ok"] = true; body["text"] = text
            } else {
                body["ok"] = false
                body["error"] = text.map { String($0.prefix(400)) } ?? "Claude Code stopped (exit \(proc.terminationStatus))."
            }
            self.report(id, body)
            DispatchQueue.main.async {
                self.process = nil
                self.current = nil
                self.step = nil
                self.releaseAwake()
                self.onChange?()
                self.poll()
            }
        }

        do {
            try p.run()
            process = p
            input.fileHandleForWriting.write(prompt.data(using: .utf8) ?? Data())
            try? input.fileHandleForWriting.close()
        } catch {
            report(id, ["event": "done", "ok": false, "error": "Couldn't start Claude Code: \(error.localizedDescription)"])
            current = nil
            releaseAwake()
            onChange?()
        }
    }

    func stop() {
        guard let p = process, p.isRunning else { return }
        stopped = true
        p.terminate()
    }

    // The display can sleep; the Mac itself stays up while Claude works. A closed MacBook lid still sleeps.
    private func holdAwake() {
        guard !holding else { return }
        holding = IOPMAssertionCreateWithName(kIOPMAssertPreventUserIdleSystemSleep as CFString, IOPMAssertionLevel(kIOPMAssertionLevelOn),
                                              "Claude Code is working on a Brief Me hand-off" as CFString, &assertion) == kIOReturnSuccess
    }
    private func releaseAwake() {
        guard holding else { return }
        IOPMAssertionRelease(assertion)
        holding = false
    }
}

/// What one run has read so far from Claude Code's output (shared by the output reader and the exit handler).
final class RunState {
    let lock = NSLock()
    var buffer = Data()
    var final: String?
    var failed = false
    var sid: String?
    var lastStep = ""
}
