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
        t.id == "claude" ? (text(claudeSettings).contains(marker) && text(claudeSettings).contains("PermissionRequest")) : text(codexHooks).contains("agent-hook.sh")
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
        var s = readJSON(claudeSettings)
        var hooks = strip((s["hooks"] as? [String: Any]) ?? [:]) { (($0["url"] as? String) ?? "").contains(marker) }
        // Stop and PermissionRequest may wait (only while Kevin is away) for his answer from Brief Me; the rest return at once.
        let plan: [(String, String?, Int)] = [("UserPromptSubmit", nil, 5), ("Stop", nil, 295), ("SessionEnd", nil, 5), ("PermissionRequest", nil, 295),
                                               ("Notification", "permission_prompt|elicitation_dialog|elicitation_url_dialog|agent_needs_input", 5)]
        for (ev, matcher, timeout) in plan {
            let h: [String: Any] = ["type": "http", "url": url, "headers": ["x-hook-token": token], "timeout": timeout]
            var g: [String: Any] = ["hooks": [h]]
            if let m = matcher { g["matcher"] = m }
            hooks[ev] = ((hooks[ev] as? [[String: Any]]) ?? []) + [g]
        }
        s["hooks"] = hooks
        try writeJSON(s, claudeSettings)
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
            let k = strip(h) { (($0["url"] as? String) ?? "").contains(marker) }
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
