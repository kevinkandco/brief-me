// Finds Claude Code and Codex on this Mac and, after one yes, tells Brief Me when they start work,
// need you, or finish. Uses each tool's own hooks and its own sign-in; Brief Me never sees a password or key.
import AppKit
import Foundation

struct AgentTool {
    let id: String          // "claude" | "codex"
    let name: String        // "Claude Code" | "Codex"
    let binary: String      // path found on this Mac
}

enum Agents {
    static let home = FileManager.default.homeDirectoryForCurrentUser
    static var claudeSettings: URL { home.appendingPathComponent(".claude/settings.json") }
    static var codexHooks: URL { home.appendingPathComponent(".codex/hooks.json") }
    static var codexConfig: URL { home.appendingPathComponent(".codex/config.toml") }
    static var hookScript: URL { home.appendingPathComponent(".briefme/agent-hook.sh") }
    static var waitScript: URL { home.appendingPathComponent(".briefme/claude-wait.sh") }
    static let marker = "/api/claude-hook"

    // GUI apps don't get the shell's PATH, so check the usual install spots and then ask a login shell.
    static func find(_ bin: String) -> String? {
        let h = home.path
        let spots = ["\(h)/.local/bin", "\(h)/.claude/local", "/opt/homebrew/bin", "/usr/local/bin", "\(h)/.npm-global/bin", "\(h)/.bun/bin", "\(h)/.volta/bin", "\(h)/.codex/bin"]
        for d in spots where FileManager.default.isExecutableFile(atPath: "\(d)/\(bin)") { return "\(d)/\(bin)" }
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/bin/zsh")
        p.arguments = ["-lc", "command -v \(bin)"]
        let out = Pipe(); p.standardOutput = out; p.standardError = Pipe()
        do { try p.run() } catch { return nil }
        p.waitUntilExit()
        let s = String(data: out.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return s.hasPrefix("/") ? s.components(separatedBy: "\n").last : nil
    }

    static func detect() -> [AgentTool] {
        var out: [AgentTool] = []
        if let c = find("claude") { out.append(AgentTool(id: "claude", name: "Claude Code", binary: c)) }
        if let x = find("codex") { out.append(AgentTool(id: "codex", name: "Codex", binary: x)) }
        return out
    }

    static func text(_ u: URL) -> String { (try? String(contentsOf: u, encoding: .utf8)) ?? "" }
    static func isWired(_ t: AgentTool) -> Bool {
        // Claude counts as wired only with the Dec 8 hooks (PermissionRequest), so older installs get offered the upgrade.
        // Dec 11: and the background waiter, so replies from Brief Me reach a session hours later.
        t.id == "claude" ? (text(claudeSettings).contains(marker) && text(claudeSettings).contains("PermissionRequest") && text(claudeSettings).contains("claude-wait.sh")) : text(codexHooks).contains("agent-hook.sh")
    }

    static func readJSON(_ u: URL) -> [String: Any] {
        guard let d = try? Data(contentsOf: u), let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any] else { return [:] }
        return j
    }
    static func writeJSON(_ j: [String: Any], _ u: URL) throws {
        try FileManager.default.createDirectory(at: u.deletingLastPathComponent(), withIntermediateDirectories: true)
        if FileManager.default.fileExists(atPath: u.path) {
            let bak = URL(fileURLWithPath: u.path + ".bak-briefme")
            try? FileManager.default.removeItem(at: bak)
            try FileManager.default.copyItem(at: u, to: bak)
        }
        let d = try JSONSerialization.data(withJSONObject: j, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])
        try d.write(to: u, options: .atomic)
    }

    /// Drop earlier Brief Me entries from a hooks dictionary, keep everything else as it was.
    static func strip(_ hooks: [String: Any], _ isOurs: ([String: Any]) -> Bool) -> [String: Any] {
        var out: [String: Any] = [:]
        for (ev, v) in hooks {
            guard let groups = v as? [[String: Any]] else { out[ev] = v; continue }
            let kept = groups.filter { g in !((g["hooks"] as? [[String: Any]]) ?? []).contains(where: isOurs) }
            if !kept.isEmpty { out[ev] = kept }
        }
        return out
    }

    static func wireClaude(url: String, token: String) throws {
        try writeWaitScript(url: url, token: token)
        var s = readJSON(claudeSettings)
        var hooks = strip((s["hooks"] as? [String: Any]) ?? [:]) { (($0["url"] as? String) ?? "").contains(marker) || (($0["command"] as? String) ?? "").contains("claude-wait.sh") }
        // PermissionRequest may wait (only while Kevin is away) for his tap in Brief Me; the rest return at once.
        // x-bm-v 2: questions don't hold the request any more, the waiter below carries the reply instead.
        let plan: [(String, String?, Int)] = [("UserPromptSubmit", nil, 5), ("Stop", nil, 20), ("SessionEnd", nil, 5), ("PermissionRequest", nil, 295),
                                               ("Notification", "permission_prompt|elicitation_dialog|elicitation_url_dialog|agent_needs_input", 5)]
        for (ev, matcher, timeout) in plan {
            let h: [String: Any] = ["type": "http", "url": url, "headers": ["x-hook-token": token, "x-bm-v": "2"], "timeout": timeout]
            var g: [String: Any] = ["hooks": [h]]
            if let m = matcher { g["matcher"] = m }
            hooks[ev] = ((hooks[ev] as? [[String: Any]]) ?? []) + [g]
        }
        // After Claude stops on a question, wait in the background (up to 12 hours) for Kevin's reply from
        // Brief Me, then wake the session with it (asyncRewake). Exits at once when there's nothing to wait for.
        let w: [String: Any] = ["type": "command", "command": "'\(waitScript.path)'", "asyncRewake": true, "timeout": 43200]
        hooks["Stop"] = ((hooks["Stop"] as? [[String: Any]]) ?? []) + [["hooks": [w]]]
        s["hooks"] = hooks
        try writeJSON(s, claudeSettings)
        UserDefaults.standard.set(url, forKey: "hookURL")
        UserDefaults.standard.set(token, forKey: "hookToken")
    }

    /// The background waiter. Asks Brief Me every 20 seconds whether Kevin replied to this session's question.
    /// A reply: print it to stderr and exit 2, which wakes the idle session with his words. Nothing to wait for: exit 0.
    static func writeWaitScript(url: String, token: String) throws {
        let script = """
        #!/bin/bash
        # Brief Me: after Claude Code stops, wait for Kevin's reply from Brief Me and bring it back here.
        body=$(cat)
        sid=$(printf '%s' "$body" | /usr/bin/sed -n 's/.*"session_id"[[:space:]]*:[[:space:]]*"\\([A-Za-z0-9_-]*\\)".*/\\1/p' | head -1)
        [ -z "$sid" ] && exit 0
        sleep 15
        while true; do
          r=$(curl -s -m 15 -X POST '\(url)/wait' -H 'content-type: application/json' -H 'x-hook-token: \(token)' --data '{"session_id":"'"$sid"'"}' 2>/dev/null)
          case "$r" in
            *'"done":true'*) exit 0 ;;
            *'"answer"'*)
              a=$(/usr/bin/osascript -l JavaScript -e 'function run(x){return JSON.parse(x[0]).answer}' "$r" 2>/dev/null)
              [ -z "$a" ] && exit 0
              echo "Kevin replied from Brief Me (he's away from this Mac): $a" >&2
              exit 2 ;;
          esac
          sleep 20
        done

        """
        try FileManager.default.createDirectory(at: waitScript.deletingLastPathComponent(), withIntermediateDirectories: true)
        try script.write(to: waitScript, atomically: true, encoding: .utf8)
        try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: waitScript.path)
    }

    /// The hook URL and token from Claude Code's settings, for installs wired before the app kept them.
    static func creds() -> (url: String, token: String)? {
        if let u = UserDefaults.standard.string(forKey: "hookURL"), let t = UserDefaults.standard.string(forKey: "hookToken") { return (u, t) }
        guard let hooks = readJSON(claudeSettings)["hooks"] as? [String: Any] else { return nil }
        for (_, v) in hooks {
            for g in (v as? [[String: Any]]) ?? [] {
                for h in (g["hooks"] as? [[String: Any]]) ?? [] {
                    if let u = h["url"] as? String, u.contains(marker), let t = (h["headers"] as? [String: Any])?["x-hook-token"] as? String { return (u, t) }
                }
            }
        }
        return nil
    }

    /// Codex hooks run commands, not URLs, so a tiny script forwards the event. It prints {} after Stop,
    /// which Codex expects, and nothing otherwise, so it never adds to the conversation.
    static func wireCodex(url: String, token: String) throws {
        let script = """
        #!/bin/bash
        # Brief Me: forwards one Codex hook event (JSON on stdin) so Brief Me knows when Codex needs you.
        body=$(cat)
        curl -s -m 4 -X POST '\(url)?agent=codex' -H 'content-type: application/json' -H 'x-hook-token: \(token)' --data-binary "$body" >/dev/null 2>&1 || true
        [ "$1" = "Stop" ] && echo '{}'
        exit 0

        """
        try FileManager.default.createDirectory(at: hookScript.deletingLastPathComponent(), withIntermediateDirectories: true)
        try script.write(to: hookScript, atomically: true, encoding: .utf8)
        try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: hookScript.path)

        var j = readJSON(codexHooks)
        var hooks = strip((j["hooks"] as? [String: Any]) ?? [:]) { (($0["command"] as? String) ?? "").contains("agent-hook.sh") }
        for ev in ["UserPromptSubmit", "Stop", "PermissionRequest", "SessionEnd"] {
            let h: [String: Any] = ["type": "command", "command": "'\(hookScript.path)' \(ev)", "timeout": ev == "SessionEnd" ? 2 : 5]
            hooks[ev] = ((hooks[ev] as? [[String: Any]]) ?? []) + [["hooks": [h]]]
        }
        j["hooks"] = hooks
        try writeJSON(j, codexHooks)
    }

    /// Codex reads hooks from hooks.json or inline [hooks] in config.toml, one format per place. If config.toml
    /// already has inline hooks, don't add a second source behind the user's back.
    static var codexHasInlineHooks: Bool {
        text(codexConfig).components(separatedBy: "\n").contains { $0.trimmingCharacters(in: .whitespaces).hasPrefix("[hooks") || $0.trimmingCharacters(in: .whitespaces).hasPrefix("[[hooks") }
    }

    static func unwire() {
        var s = readJSON(claudeSettings)
        if let h = s["hooks"] as? [String: Any] {
            let k = strip(h) { (($0["url"] as? String) ?? "").contains(marker) || (($0["command"] as? String) ?? "").contains("claude-wait.sh") }
            if k.isEmpty { s.removeValue(forKey: "hooks") } else { s["hooks"] = k }
            try? writeJSON(s, claudeSettings)
        }
        var j = readJSON(codexHooks)
        if let h = j["hooks"] as? [String: Any] {
            let k = strip(h) { (($0["command"] as? String) ?? "").contains("agent-hook.sh") }
            if k.isEmpty { j.removeValue(forKey: "hooks") } else { j["hooks"] = k }
            try? writeJSON(j, codexHooks)
        }
    }

    // MARK: catch up

    /// Claude Code keeps each session as JSONL under ~/.claude/projects. For sessions touched in the last day,
    /// send where each one stands as if it had just stopped, so Brief Me starts with the full picture.
    static func catchUpClaude(url: String, token: String) {
        let root = home.appendingPathComponent(".claude/projects")
        guard let e = FileManager.default.enumerator(at: root, includingPropertiesForKeys: [.contentModificationDateKey]) else { return }
        let since = Date().addingTimeInterval(-24 * 3600)
        var sent = 0
        for case let f as URL in e where f.pathExtension == "jsonl" && sent < 25 {
            guard let mod = (try? f.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate, mod > since else { continue }
            guard let h = try? FileHandle(forReadingFrom: f) else { continue }
            let size = (try? h.seekToEnd()) ?? 0
            try? h.seek(toOffset: size > 400_000 ? size - 400_000 : 0)
            let tail = String(data: h.readDataToEndOfFile(), encoding: .utf8) ?? ""
            try? h.close()
            var last: String? = nil, cwd: String? = nil, title: String? = nil, lastWasAssistant = false
            for line in tail.split(separator: "\n") {
                guard let d = line.data(using: .utf8), let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any] else { continue }
                if let c = j["cwd"] as? String { cwd = c }
                if j["type"] as? String == "custom-title", let t = j["customTitle"] as? String { title = t }
                guard let type = j["type"] as? String, type == "user" || type == "assistant", j["isSidechain"] as? Bool != true,
                      let msg = j["message"] as? [String: Any] else { continue }
                let parts = (msg["content"] as? [[String: Any]]) ?? []
                let txt = (msg["content"] as? String) ?? parts.compactMap { $0["type"] as? String == "text" ? $0["text"] as? String : nil }.joined(separator: "\n")
                if type == "assistant", !txt.isEmpty { last = txt; lastWasAssistant = true }
                else if type == "user", !txt.isEmpty, !parts.contains(where: { $0["type"] as? String == "tool_result" }) { lastWasAssistant = false }
            }
            guard lastWasAssistant, let msg = last else { continue }
            var body: [String: Any] = ["session_id": f.deletingPathExtension().lastPathComponent, "hook_event_name": "Stop", "last_assistant_message": msg, "cwd": cwd ?? ""]
            if let t = title { body["session_title"] = t }
            post(url: url, token: token, body: body)
            sent += 1
        }
    }

    static func post(url: String, token: String, body: [String: Any]) {
        guard let u = URL(string: url), let d = try? JSONSerialization.data(withJSONObject: body, options: [.withoutEscapingSlashes]) else { return }
        var r = URLRequest(url: u); r.httpMethod = "POST"; r.httpBody = d; r.timeoutInterval = 8
        r.setValue("application/json", forHTTPHeaderField: "content-type"); r.setValue(token, forHTTPHeaderField: "x-hook-token")
        URLSession.shared.dataTask(with: r).resume()
    }
}
