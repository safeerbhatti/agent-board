// Native macOS folder chooser for Agent Board's "Choose…" button.
// Usage: pick-folder [start-folder]  → prints the chosen path, exit 1 on cancel.  --check: start up and exit (for timing).
import AppKit

let args = Array(CommandLine.arguments.dropFirst())
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
if args.first == "--check" { app.activate(ignoringOtherApps: true); print("ok"); exit(0) }

let panel = NSOpenPanel()
panel.canChooseDirectories = true
panel.canChooseFiles = false
panel.allowsMultipleSelection = false
panel.canCreateDirectories = true
panel.prompt = "Choose"
panel.message = "Where does this agent live?"
panel.level = .floating
if let start = args.first { panel.directoryURL = URL(fileURLWithPath: start, isDirectory: true) }
app.activate(ignoringOtherApps: true)
if panel.runModal() == .OK, let url = panel.url { print(url.path); exit(0) }
exit(1)
