-- Gideon macOS helper.
-- Compiled into Gideon.app with osacompile so it has a stable TCC identity
-- (bundle id com.gideon.helper). This lets macOS grant Automation access to
-- Contacts + Messages once, persistently, instead of fighting Node's
-- per-binary TCC attribution.
--
-- Invoked with: ./Gideon.app/Contents/MacOS/applet <command> <args...>
-- Commands:
--   lookup-contact <query>
--   send-imessage  <recipient> <body> [iMessage|SMS]

on run argv
	if (count of argv) is 0 then return "error: no command"
	set cmd to item 1 of argv

	if cmd is "lookup-contact" then
		if (count of argv) < 2 then return "error: lookup-contact requires <query>"
		return lookupContact(item 2 of argv)

	else if cmd is "send-imessage" then
		if (count of argv) < 3 then return "error: send-imessage requires <to> <body> [service]"
		set svc to "iMessage"
		if (count of argv) ≥ 4 then set svc to item 4 of argv
		return sendIMessage(item 2 of argv, item 3 of argv, svc)

	else
		return "error: unknown command " & cmd
	end if
end run

on lookupContact(queryStr)
	set output to ""
	tell application "Contacts"
		set matches to (every person whose name contains queryStr)
		repeat with p in matches
			set pname to name of p
			set phList to ""
			repeat with ph in phones of p
				set phList to phList & (value of ph) & ","
			end repeat
			set emList to ""
			repeat with em in emails of p
				set emList to emList & (value of em) & ","
			end repeat
			set output to output & pname & tab & phList & tab & emList & linefeed
		end repeat
	end tell
	return output
end lookupContact

on sendIMessage(toAddr, bodyText, svc)
	tell application "Messages"
		if svc is "SMS" then
			set targetService to 1st service whose service type = SMS
		else
			set targetService to 1st service whose service type = iMessage
		end if
		set targetBuddy to buddy toAddr of targetService
		send bodyText to targetBuddy
	end tell
	return "ok"
end sendIMessage
