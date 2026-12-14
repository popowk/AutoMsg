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
        guard entries.isEmpty else { throw LiteError(text: "已有 Lite 数据但钥匙串密钥缺失，请先恢复密钥") }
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
func launchHost(resources: URL, profile: URL, key: Data, port: Int, output: Pipe?) throws -> Process {
    let child = Process()
    child.executableURL = resources.appendingPathComponent("node")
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
        item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        item.button?.title = "AutoMsg"
        if let url = Bundle.main.url(forResource: "AutoMsg", withExtension: "png"), let image = NSImage(contentsOf: url) {
            image.size = NSSize(width: 18, height: 18)
            item.button?.image = image
            item.button?.imagePosition = .imageLeft
        }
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
            let alert = NSAlert(); alert.messageText = "AutoMsg Lite 无法启动"; alert.informativeText = error.localizedDescription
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

if CommandLine.arguments.contains("--self-test") {
    guard let resources = Bundle.main.resourceURL else { exit(1) }
    let child = Process()
    child.executableURL = resources.appendingPathComponent("node")
    child.arguments = [resources.appendingPathComponent("app/scripts/lite-host.cjs").path, "--self-test"]
    do { try child.run(); child.waitUntilExit(); exit(child.terminationStatus) }
    catch { fputs("Lite self-test failed\n", stderr); exit(1) }
}
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let delegate = Delegate()
app.delegate = delegate
app.run()
