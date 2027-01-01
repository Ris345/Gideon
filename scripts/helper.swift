// Gideon macOS helper — Swift CLI compiled into Gideon.app so it has a
// stable TCC identity for Contacts + Automation grants. See
// scripts/build-helper.sh for the build pipeline.
//
// Commands:
//   lookup-contact <query>
//   send-imessage  <to> <body> [iMessage|SMS]

import Foundation
import Contacts
import AppKit
import ScreenCaptureKit

// Parse a leading --out <path> flag so we can capture output when launched
// via `open -W -a Gideon.app --args` (where stdout goes to Console.app, not
// the launcher). If --out is present, writes go to that file; otherwise
// they go to stdout for direct-from-terminal invocation.
var rawArgs = CommandLine.arguments
var outputPath: String? = nil
if rawArgs.count >= 3 && rawArgs[1] == "--out" {
  outputPath = rawArgs[2]
  rawArgs = [rawArgs[0]] + Array(rawArgs.dropFirst(3))
}
let args = rawArgs
let outputFileHandle: FileHandle? = outputPath.flatMap { path in
  FileManager.default.createFile(atPath: path, contents: nil)
  return FileHandle(forWritingAtPath: path)
}

@inline(__always) func die(_ msg: String, code: Int32 = 1) -> Never {
  let line = msg + "\n"
  if let h = outputFileHandle {
    h.write(Data(line.utf8))
    try? h.close()
  } else {
    FileHandle.standardError.write(Data(line.utf8))
  }
  exit(code)
}

@inline(__always) func out(_ s: String) {
  if let h = outputFileHandle {
    h.write(Data(s.utf8))
  } else {
    FileHandle.standardOutput.write(Data(s.utf8))
  }
}

guard args.count >= 2 else { die("error: no command") }
let cmd = args[1]

switch cmd {
case "lookup-contact":
  guard args.count >= 3 else { die("error: lookup-contact requires <query>") }
  lookupContact(query: args[2])

case "send-imessage":
  guard args.count >= 4 else { die("error: send-imessage requires <to> <body> [service]") }
  let service = args.count >= 5 ? args[4] : "iMessage"
  sendImessage(to: args[2], body: args[3], service: service)

case "list-windows":
  listWindows()

case "look-window":
  guard args.count >= 3, let id = UInt32(args[2]) else { die("error: look-window requires <id>") }
  look(windowId: id)

case "look-screen":
  look(windowId: nil)

default:
  die("error: unknown command \(cmd)")
}

// Flush the output file before exit so Node doesn't read a half-written buffer.
if let h = outputFileHandle { try? h.close() }

func lookupContact(query: String) {
  let store = CNContactStore()
  let keys: [CNKeyDescriptor] = [
    CNContactGivenNameKey as CNKeyDescriptor,
    CNContactFamilyNameKey as CNKeyDescriptor,
    CNContactOrganizationNameKey as CNKeyDescriptor,
    CNContactPhoneNumbersKey as CNKeyDescriptor,
    CNContactEmailAddressesKey as CNKeyDescriptor,
  ]
  let predicate = CNContact.predicateForContacts(matchingName: query)
  do {
    let contacts = try store.unifiedContacts(matching: predicate, keysToFetch: keys)
    for c in contacts {
      var name = "\(c.givenName) \(c.familyName)".trimmingCharacters(in: .whitespaces)
      if name.isEmpty { name = c.organizationName }
      let phones = c.phoneNumbers.map { $0.value.stringValue }.joined(separator: ",")
      let emails = c.emailAddresses.map { $0.value as String }.joined(separator: ",")
      out("\(name)\t\(phones)\t\(emails)\n")
    }
  } catch let err as NSError {
    // 100 = CNErrorCodeAuthorizationDenied; print a hint the Node side can match on.
    if err.domain == CNErrorDomain && err.code == 100 {
      die("error: not authorized to access Contacts")
    }
    die("error: \(err.localizedDescription)")
  }
}

func sendImessage(to: String, body: String, service: String) {
  let bodyEsc = body
    .replacingOccurrences(of: "\\", with: "\\\\")
    .replacingOccurrences(of: "\"", with: "\\\"")
  let toEsc = to
    .replacingOccurrences(of: "\\", with: "\\\\")
    .replacingOccurrences(of: "\"", with: "\\\"")
  let svcType = service.lowercased() == "sms" ? "SMS" : "iMessage"
  let source = """
    tell application "Messages"
      set targetService to 1st service whose service type = \(svcType)
      set targetBuddy to buddy "\(toEsc)" of targetService
      send "\(bodyEsc)" to targetBuddy
    end tell
    """
  var error: NSDictionary?
  guard let script = NSAppleScript(source: source) else {
    die("error: could not compile AppleScript")
  }
  script.executeAndReturnError(&error)
  if let e = error {
    let errStr = "\(e)"
    if errStr.contains("-1743") || errStr.contains("not allowed") {
      die("error: not authorized to send Apple events to Messages")
    }
    die("error: \(errStr)")
  }
  out("ok\n")
}

// ───────────────── screen ─────────────────

/// Windows that must never be captured, and whose titles are never reported.
/// Website checks rely on window titles, so they are best effort.
func isPrivate(app: String, title: String) -> Bool {
  let apps = ["1password", "bitwarden", "lastpass", "dashlane", "keepass", "keeper", "enpass",
              "proton pass", "nordpass", "passwords", "keychain access"]
  if apps.contains(where: { app.lowercased().contains($0) }) { return true }
  let pattern = "incognito|private browsing|inprivate|password|\\b(bank|banking|chase|wells fargo|citi|" +
    "capital one|american express|paypal|venmo|fidelity|schwab|vanguard|robinhood|coinbase)\\b"
  return title.range(of: pattern, options: [.regularExpression, .caseInsensitive]) != nil
}

func isPrivate(_ w: SCWindow) -> Bool {
  isPrivate(app: w.owningApplication?.applicationName ?? "", title: w.title ?? "")
}

func printJSON(_ value: Any) {
  guard let data = try? JSONSerialization.data(withJSONObject: value) else { die("error: could not encode result") }
  out(String(decoding: data, as: UTF8.self))
}

func requireScreenAccess() {
  if CGPreflightScreenCaptureAccess() { return }
  CGRequestScreenCaptureAccess() // prompts the first time
  die("error: screen recording permission not granted")
}

/// Runs async ScreenCaptureKit work from this synchronous command-line tool.
func wait<T>(_ work: @escaping () async throws -> T) -> T {
  let done = DispatchSemaphore(value: 0)
  var result: Result<T, Error>?
  Task.detached {
    do { result = .success(try await work()) } catch { result = .failure(error) }
    done.signal()
  }
  if done.wait(timeout: .now() + 15) == .timedOut { die("error: screen capture timed out") }
  switch result! {
  case .success(let value): return value
  case .failure(let error): die("error: \(error.localizedDescription)")
  }
}

func allContent() -> SCShareableContent {
  wait { try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: false) }
}

func listWindows() {
  requireScreenAccess()
  // CGWindowList is ordered front to back; ScreenCaptureKit makes no promise.
  let info = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
  let order = info.compactMap { ($0[kCGWindowNumber as String] as? NSNumber)?.uint32Value }
  let rank = Dictionary(order.enumerated().map { ($1, $0) }, uniquingKeysWith: { a, _ in a })
  let windows = allContent().windows
    .filter { $0.windowLayer == 0 && $0.frame.width >= 200 && $0.frame.height >= 100 }
    .filter { $0.isOnScreen || !($0.title ?? "").isEmpty }
    .sorted { (rank[$0.windowID] ?? Int.max) < (rank[$1.windowID] ?? Int.max) }
    .prefix(60)
  printJSON(windows.map { w -> [String: Any] in
    let hidden = isPrivate(w)
    return [
      "id": Int(w.windowID),
      "app": w.owningApplication?.applicationName ?? "unknown",
      "title": hidden ? "(private, cannot be viewed)" : String((w.title ?? "").prefix(120)),
      "size": "\(Int(w.frame.width))x\(Int(w.frame.height))",
      "visible": w.isOnScreen,
    ]
  })
}

func look(windowId: UInt32?) {
  requireScreenAccess()
  let content = allContent()
  let filter: SCContentFilter
  var info: [String: Any] = [:]
  if let id = windowId {
    guard let w = content.windows.first(where: { $0.windowID == id }) else { die("error: that window is no longer open") }
    if isPrivate(w) { die("error: that window is private and cannot be viewed") }
    filter = SCContentFilter(desktopIndependentWindow: w)
    info = ["app": w.owningApplication?.applicationName ?? "unknown", "title": w.title ?? ""]
  } else {
    guard let d = content.displays.first(where: { $0.displayID == CGMainDisplayID() }) ?? content.displays.first
    else { die("error: no display found") }
    filter = SCContentFilter(display: d, excludingWindows: content.windows.filter { isPrivate($0) })
    info = ["app": "main display", "title": ""]
  }

  // Claude downsizes beyond about this size anyway; bigger only costs time.
  let size = filter.contentRect.size
  let scale = min(CGFloat(filter.pointPixelScale), 1500 / max(size.width, size.height, 1))
  let config = SCStreamConfiguration()
  config.width = max(1, Int(size.width * scale))
  config.height = max(1, Int(size.height * scale))
  config.showsCursor = false
  let image = wait { try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config) }
  guard let jpeg = NSBitmapImageRep(cgImage: image).representation(using: .jpeg, properties: [.compressionFactor: 0.8])
  else { die("error: could not encode the capture") }
  info["image"] = jpeg.base64EncodedString()
  printJSON(info)
}
