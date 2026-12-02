import AppKit
import WebKit

final class LifeOS: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKScriptMessageHandler {
    private var window: NSWindow!
    private var web: WKWebView!
    private var engine: Process?
    private var vault: URL?
    private var origin: URL?
    private var opening = false
    private let cli = Bundle.main.resourceURL!.appendingPathComponent("engine/life-os-cli")

    func applicationDidFinishLaunching(_ notification: Notification) {
        let menu = NSMenu()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "Quit Life OS", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        menu.addItem(withTitle: "", action: nil, keyEquivalent: "").submenu = appMenu
        let file = NSMenu(title: "File")
        for (title, action, key) in [("Open Folder…", #selector(openFolder), "o"),
                                      ("Open Hermes in Vault", #selector(openHermes), "h")] {
            let item = file.addItem(withTitle: title, action: action, keyEquivalent: key)
            item.target = self
            if key == "h" { item.keyEquivalentModifierMask = [.command, .shift] }
        }
        menu.addItem(withTitle: "", action: nil, keyEquivalent: "").submenu = file
        let edit = NSMenu(title: "Edit")
        for (title, action, key) in [("Copy","copy:","c"),("Paste","paste:","v"),("Select All","selectAll:","a")] {
            edit.addItem(withTitle: title, action: Selector(action), keyEquivalent: key)
        }
        menu.addItem(withTitle: "", action: nil, keyEquivalent: "").submenu = edit
        NSApp.mainMenu = menu

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.preferences.isElementFullscreenEnabled = true
        config.userContentController.add(self, name: "openFolder")
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        window = NSWindow(contentRect: NSRect(x: 0,y: 0,width: 1180,height: 780),
                          styleMask: [.titled,.closable,.miniaturizable,.resizable], backing: .buffered, defer: false)
        window.title = "Life OS"
        window.minSize = NSSize(width: 370,height: 360)
        window.contentView = web
        window.center()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        if let bytes = UserDefaults.standard.data(forKey: "vaultBookmark") {
            var stale = false
            if let saved = try? URL(resolvingBookmarkData: bytes, options: [.withoutUI], relativeTo: nil,
                                    bookmarkDataIsStale: &stale), !stale {
                load(saved)
                return
            }
        }
        openFolder()
    }

    @objc private func openFolder() {
        guard !opening else { return }
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.canCreateDirectories = true
        panel.prompt = "Open vault"
        panel.message = "Open an Obsidian vault or choose an empty folder to start a personal memory vault."
        panel.directoryURL = vault ?? FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
        if panel.runModal() == .OK, let url = panel.url { load(url) }
        else if vault == nil { NSApp.terminate(nil) }
    }

    private func load(_ folder: URL) {
        guard !opening else { return }
        let folder = folder.standardizedFileURL.resolvingSymlinksInPath()
        opening = true
        let executable = cli
        DispatchQueue.global(qos: .userInitiated).async {
            var child: Process?
            do {
                let entries = try FileManager.default.contentsOfDirectory(atPath: folder.path)
                let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
                if (folder.path == documents?.path || folder.path == FileManager.default.homeDirectoryForCurrentUser.path),
                   !entries.contains(".obsidian"), !entries.contains(".life-os.json") {
                    throw self.error("Choose the personal vault folder inside this directory.")
                }
                if entries.allSatisfy({ $0 == ".DS_Store" }) || entries.contains(".life-os-creating") {
                    let initVault = Process()
                    initVault.executableURL = executable
                    initVault.arguments = ["init","--vault",folder.path]
                    try initVault.run()
                    initVault.waitUntilExit()
                    guard initVault.terminationStatus == 0 else { throw self.error("Could not initialize this folder.") }
                }
                let process = Process()
                let ready = Pipe()
                process.executableURL = executable
                process.arguments = ["serve","--vault",folder.path,"--port","0"]
                process.standardOutput = ready
                try process.run()
                child = process
                let message = ready.fileHandleForReading.availableData
                guard let line = String(data: message,encoding: .utf8),
                      let address = URL(string: line.trimmingCharacters(in: .whitespacesAndNewlines)),
                      address.host == "127.0.0.1", address.scheme == "http", address.port != nil else {
                    throw self.error("The vault could not be read. Check the folder permissions and try again.")
                }
                DispatchQueue.main.async {
                    let previous = self.engine
                    self.engine = process
                    self.origin = address
                    self.vault = folder
                    self.opening = false
                    self.window.title = folder.lastPathComponent + " · Life OS"
                    if let bookmark = try? folder.bookmarkData(options: [], includingResourceValuesForKeys: nil, relativeTo: nil) {
                        UserDefaults.standard.set(bookmark, forKey: "vaultBookmark")
                    }
                    self.web.load(URLRequest(url: address))
                    if previous?.isRunning == true { previous?.terminate() }
                }
            } catch {
                if child?.isRunning == true { child?.terminate() }
                DispatchQueue.main.async {
                    self.opening = false
                    self.alert(error.localizedDescription)
                    if self.vault == nil { self.openFolder() }
                }
            }
        }
    }

    @objc private func openHermes() {
        guard let vault = vault else { return }
        func quote(_ text: String) -> String { "'" + text.replacingOccurrences(of: "'", with: "'\\''") + "'" }
        let command = "cd -- " + quote(vault.path) + " && export LIFE_OS_CLI=" + quote(cli.path)
            + " && hermes chat --in " + quote(vault.path) + " -t file,terminal,skills"
        let runner = Process()
        runner.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
        runner.arguments = ["-e", "on run argv", "-e", "tell application \"Terminal\"",
                            "-e","activate","-e","do script (item 1 of argv)","-e","end tell","-e","end run",command]
        runner.terminationHandler = { proc in
            if proc.terminationStatus != 0 { DispatchQueue.main.async { self.alert("Terminal could not open. Check the macOS Automation permission for Life OS.") } }
        }
        do { try runner.run() } catch { alert(error.localizedDescription) }
    }

    private func error(_ description: String) -> NSError {
        NSError(domain: "LifeOS", code: 1, userInfo: [NSLocalizedDescriptionKey:description])
    }
    private func alert(_ text: String) {
        let alert = NSAlert()
        alert.messageText = "Life OS"
        alert.informativeText = text
        alert.runModal()
    }
    private func isVaultPage(_ url: URL?) -> Bool {
        guard let url = url, let origin = origin else { return false }
        return url.scheme == origin.scheme && url.host == origin.host && url.port == origin.port
    }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.frameInfo.isMainFrame && isVaultPage(message.frameInfo.request.url) { openFolder() }
    }
    func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if isVaultPage(action.request.url) { decisionHandler(.allow); return }
        if action.navigationType == .linkActivated, let url = action.request.url, url.scheme == "obsidian" {
            NSWorkspace.shared.open(url)
        }
        decisionHandler(.cancel)
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ notification: Notification) {
        if engine?.isRunning == true { engine?.terminate() }
    }
}

let app = NSApplication.shared
let controller = LifeOS()
app.setActivationPolicy(.regular)
app.delegate = controller
app.run()
