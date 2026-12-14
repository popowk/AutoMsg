import AppKit
import Foundation
import Security

struct LiteError: LocalizedError {
    let text: String
    var errorDescription: String? { text }
}
func masterKey(profile: URL) throws -> Data {
    let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "pet.tmd.automsg.lite",
        kSecAttrAccount as String: profile.standardizedFileURL.path
    ]
    var lookup = query
    lookup[kSecReturnData as String] = true
    lookup[kSecMatchLimit as String] = kSecMatchLimitOne
    var result: CFTypeRef?
    let status = SecItemCopyMatching(lookup as CFDictionary, &result)
    if status == errSecSuccess {
        guard let key = result as? Data, key.count == 32 else { throw LiteError(text: "钥匙串密钥无效") }
        return key
    }
    guard status == errSecItemNotFound else { throw LiteError(text: "无法访问系统钥匙串 (" + String(status) + ")") }
    // Never silently replace a lost key for an existing profile.
    if FileManager.default.fileExists(atPath: profile.path) {
        let entries = try FileManager.default.contentsOfDirectory(atPath: profile.path)
        guard entries.isEmpty else { throw LiteError(text: "已有 AutoMsg 数据但钥匙串密钥缺失，请先恢复密钥") }
    }
    var key = Data(count: 32)
    let randomStatus = key.withUnsafeMutableBytes { buffer in SecRandomCopyBytes(kSecRandomDefault, 32, buffer.baseAddress!) }
    guard randomStatus == errSecSuccess else { throw LiteError(text: "无法生成安全密钥") }
    var item = query
    item[kSecValueData as String] = key
    let saved = SecItemAdd(item as CFDictionary, nil)
    if saved == errSecDuplicateItem { return try masterKey(profile: profile) }
    guard saved == errSecSuccess else { throw LiteError(text: "无法保存钥匙串密钥 (" + String(saved) + ")") }
    return key
}
// Finder-launched apps do not inherit a terminal's full PATH. Probe
// installed executables directly, without a shell or a bundled fallback.
func nodeEnvironment() -> [String: String] {
    var env = ProcessInfo.processInfo.environment
    env.removeValue(forKey: "NODE_OPTIONS")
    env.removeValue(forKey: "NODE_PATH")
    return env
}
func systemNode() throws -> URL {
    let fm = FileManager.default
    let env = nodeEnvironment()
    let home = fm.homeDirectoryForCurrentUser.path
    var candidates: [String] = []
    for dir in (env["PATH"] ?? "").split(separator: ":") where dir.hasPrefix("/") {
        candidates.append(String(dir) + "/node")
    }
    if let bin = env["NVM_BIN"], bin.hasPrefix("/") { candidates.append(bin + "/node") }
    candidates += ["/opt/homebrew/bin/node", "/opt/homebrew/opt/node@26/bin/node", "/opt/homebrew/opt/node@24/bin/node",
                   "/usr/local/bin/node", "/usr/local/opt/node@26/bin/node", "/usr/local/opt/node@24/bin/node", "/usr/bin/node",
                   home + "/.volta/bin/node", home + "/.local/share/mise/shims/node",
                   home + "/.asdf/shims/node"]
    for root in [env["NVM_DIR"] ?? home + "/.nvm", home + "/.local/share/fnm"] where root.hasPrefix("/") {
        for folder in [root + "/versions/node", root + "/node-versions"] {
            let versions = (try? fm.contentsOfDirectory(atPath: folder)) ?? []
            for v in versions.filter({ ($0.hasPrefix("v24.") || $0.hasPrefix("v26.")) }).sorted(by: { $0.compare($1, options: .numeric) == .orderedDescending }) {
                candidates += [folder + "/" + v + "/bin/node", folder + "/" + v + "/installation/bin/node"]
            }
        }
    }
    let bundled = Bundle.main.bundleURL.resolvingSymlinksInPath().standardizedFileURL.path + "/"
    var seen = Set<String>()
    for path in candidates where seen.insert(path).inserted {
        let url = URL(fileURLWithPath: path).resolvingSymlinksInPath()
        guard !url.path.hasPrefix(bundled), fm.isExecutableFile(atPath: url.path) else { continue }
        let probe = Process()
        probe.executableURL = url
        probe.environment = env
        probe.currentDirectoryURL = URL(fileURLWithPath: home, isDirectory: true)
        probe.arguments = ["-e", "if(!['24','26'].includes(process.versions.node.split('.')[0])||process.arch!=='arm64')process.exit(1);require('node:sqlite')"]
        probe.standardOutput = FileHandle.nullDevice
        probe.standardError = FileHandle.nullDevice
        do {
            try probe.run()
            let deadline = Date().addingTimeInterval(3)
            while probe.isRunning && Date() < deadline { Thread.sleep(forTimeInterval: 0.025) }
            if probe.isRunning { probe.terminate(); continue }
            if probe.terminationStatus == 0 { return url }
        } catch { continue }
    }
    throw LiteError(text: "未找到可用的 Node.js 24 或 26 (Apple Silicon)。请安装 Node.js 后重新打开 AutoMsg。Homebrew: brew install node@24")
}
func launchHost(resources: URL, profile: URL, key: Data, port: Int, output: Pipe?) throws -> Process {
    let child = Process()
    child.executableURL = try systemNode()
    child.environment = nodeEnvironment()
    child.arguments = [resources.appendingPathComponent("app/scripts/lite-host.cjs").path,
                       "--data-dir", profile.path, "--key-stdin", "--port", String(port), "--managed"]
    child.currentDirectoryURL = resources.appendingPathComponent("app")
    let input = Pipe()
    child.standardInput = input
    if let output = output { child.standardOutput = output }
    try child.run()
    do {
        try input.fileHandleForWriting.write(contentsOf: key)
        try input.fileHandleForWriting.close()
    } catch {
        if child.isRunning { child.terminate() }
        throw error
    }
    return child
}
// The menu bar needs a dedicated transparent template glyph, not the
// square launcher artwork. AppKit supplies the correct light/dark tint.
func menuBarIcon() -> NSImage {
    let image = NSImage(size: NSSize(width: 18, height: 18), flipped: false) { _ in
        NSColor.black.setStroke()
        NSColor.black.setFill()
        let bubble = NSBezierPath()
        bubble.lineWidth = 1.55
        bubble.lineCapStyle = .round
        bubble.lineJoinStyle = .round
        bubble.move(to: NSPoint(x: 15.7, y: 10.0))
        bubble.curve(to: NSPoint(x: 9.0, y: 16.0), controlPoint1: NSPoint(x: 15.7, y: 13.5), controlPoint2: NSPoint(x: 12.7, y: 16.0))
        bubble.curve(to: NSPoint(x: 2.0, y: 9.3), controlPoint1: NSPoint(x: 5.1, y: 16.0), controlPoint2: NSPoint(x: 2.0, y: 13.1))
        bubble.curve(to: NSPoint(x: 3.8, y: 5.1), controlPoint1: NSPoint(x: 2.0, y: 7.7), controlPoint2: NSPoint(x: 2.7, y: 6.2))
        bubble.line(to: NSPoint(x: 2.8, y: 2.4))
        bubble.line(to: NSPoint(x: 6.1, y: 3.9))
        bubble.curve(to: NSPoint(x: 9.0, y: 3.2), controlPoint1: NSPoint(x: 7.0, y: 3.4), controlPoint2: NSPoint(x: 8.0, y: 3.2))
        bubble.stroke()
        for x in [6.0, 9.0, 12.0] {
            NSBezierPath(ovalIn: NSRect(x: x - 0.85, y: 9.0, width: 1.7, height: 1.7)).fill()
        }
        let arrow = NSBezierPath()
        arrow.lineWidth = 1.55
        arrow.lineCapStyle = .round
        arrow.lineJoinStyle = .round
        arrow.move(to: NSPoint(x: 7.0, y: 6.1))
        arrow.curve(to: NSPoint(x: 16.2, y: 7.2), controlPoint1: NSPoint(x: 10.5, y: 4.9), controlPoint2: NSPoint(x: 13.5, y: 5.5))
        arrow.move(to: NSPoint(x: 12.9, y: 8.7))
        arrow.line(to: NSPoint(x: 16.2, y: 7.2))
        arrow.line(to: NSPoint(x: 14.3, y: 4.2))
        arrow.stroke()
        return true
    }
    image.isTemplate = true
    return image
}

final class Delegate: NSObject, NSApplicationDelegate {
    var item: NSStatusItem!
    var openItem: NSMenuItem!
    var stateItem: NSMenuItem!
    var child: Process?
    var output: Pipe?
    var address: URL?
    var buffer = Data()
    var terminating = false
    var servicePort = 0
    func applicationDidFinishLaunching(_ notification: Notification) {
        item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        item.button?.title = ""
        item.button?.image = menuBarIcon()
        item.button?.imagePosition = .imageOnly
        item.button?.toolTip = "AutoMsg"
        item.button?.setAccessibilityLabel("AutoMsg")
        let menu = NSMenu()
        openItem = NSMenuItem(title: "打开管理后台", action: #selector(openPanel), keyEquivalent: "")
        openItem.target = self; openItem.isEnabled = false
        menu.addItem(openItem)
        stateItem = NSMenuItem(title: "服务启动中", action: nil, keyEquivalent: "")
        menu.addItem(stateItem)
        menu.addItem(.separator())
        let quit = NSMenuItem(title: "退出", action: #selector(quitApp), keyEquivalent: "q")
        quit.target = self; menu.addItem(quit)
        menu.autoenablesItems = false
        item.menu = menu
        startHost()
    }
    func startHost() {
        buffer.removeAll()
        stateItem.title = "服务启动中"
        do {
            guard let resources = Bundle.main.resourceURL else { throw LiteError(text: "应用资源目录缺失") }
            let support = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
            let profile = support.appendingPathComponent("AutoMsg Lite", isDirectory: true)
            let key = try masterKey(profile: profile)
            let pipe = Pipe()
            output = pipe
            let process = try launchHost(resources: resources, profile: profile, key: key, port: servicePort, output: pipe)
            child = process
            process.terminationHandler = { [weak self] p in
                DispatchQueue.main.async { self?.finished(p) }
            }
            pipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
                let data = handle.availableData
                if data.isEmpty { handle.readabilityHandler = nil; return }
                DispatchQueue.main.async { self?.consume(data) }
            }
            if !process.isRunning { finished(process) }
        } catch {
            stateItem.title = "启动失败"
            let alert = NSAlert(); alert.messageText = "AutoMsg 无法启动"; alert.informativeText = error.localizedDescription
            alert.runModal()
        }
    }
    func consume(_ bytes: Data) {
        guard !terminating, child?.isRunning == true else { return }
        buffer.append(bytes)
        while let end = buffer.firstIndex(of: 10) {
            let line = String(decoding: buffer[..<end], as: UTF8.self)
            buffer.removeSubrange(...end)
            let prefix = "AutoMsg Lite: "
            if line.hasPrefix(prefix), let url = URL(string: String(line.dropFirst(prefix.count))),
               url.scheme == "http", url.host == "127.0.0.1", let port = url.port, (1...65535).contains(port),
               url.user == nil, url.password == nil, url.path.isEmpty, url.query == nil, url.fragment == nil {
                address = url; servicePort = port; openItem.isEnabled = true; stateItem.title = "服务运行中"
            }
        }
        if buffer.count > 65536 { buffer.removeAll() }
    }
    func finished(_ process: Process) {
        guard child === process else { return }
        output?.fileHandleForReading.readabilityHandler = nil
        child = nil; address = nil; openItem.isEnabled = false
        stateItem.title = "服务已停止 (" + String(process.terminationStatus) + ")"
        if terminating { NSApp.reply(toApplicationShouldTerminate: true) }
        else if process.terminationReason == .exit && process.terminationStatus == 75 { startHost() }
    }
    @objc func openPanel() { if let address = address { NSWorkspace.shared.open(address) } }
    @objc func quitApp() { NSApp.terminate(nil) }
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard let child = child, child.isRunning else { return .terminateNow }
        if !terminating {
            terminating = true; stateItem.title = "等待业务空闲后退出"; openItem.isEnabled = false
            child.terminate()
        }
        return .terminateLater
    }
}

if CommandLine.arguments.contains("--node-version") {
    do {
        let child = Process()
        child.executableURL = try systemNode()
        child.environment = nodeEnvironment()
        child.arguments = ["--version"]
        try child.run(); child.waitUntilExit(); exit(child.terminationStatus)
    } catch { fputs(error.localizedDescription + "\n", stderr); exit(1) }
}
if CommandLine.arguments.contains("--self-test") {
    guard let resources = Bundle.main.resourceURL else { exit(1) }
    let child = Process()
    do {
        child.executableURL = try systemNode()
        child.environment = nodeEnvironment()
        child.arguments = [resources.appendingPathComponent("app/scripts/lite-host.cjs").path, "--self-test"]
        try child.run(); child.waitUntilExit(); exit(child.terminationStatus)
    } catch { fputs(error.localizedDescription + "\n", stderr); exit(1) }
}
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let delegate = Delegate()
app.delegate = delegate
app.run()
