// Gideon macOS helper — Swift CLI compiled into Gideon.app so it has a
// stable TCC identity for Contacts + Automation grants. See
// scripts/build-helper.sh for the build pipeline.
//
// Commands:
//   lookup-contact <query>
//   send-imessage  <to> <body> [iMessage|SMS]

import Foundation
import Contacts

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
