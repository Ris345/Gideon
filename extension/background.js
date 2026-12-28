// Gideon Tab Bridge — background service worker.
//
// Long-polls the local Gideon backend for pending tab commands, executes
// them against the real Chrome using chrome.tabs.*, and POSTs the result
// back. Reconnects on any error with exponential-ish backoff.
//
// MV3 service workers are shut down after ~30s of inactivity, but an
// open fetch counts as activity, so long-polling keeps it alive. We also
// register a periodic alarm as a belt-and-braces wake-up.

const BRIDGE = "http://localhost:8787/api/chrome";
let backoffMs = 1000;

async function handle(command) {
  switch (command.type) {
    case "list": {
      const tabs = await chrome.tabs.query({});
      return {
        count: tabs.length,
        tabs: tabs.map((t) => ({
          windowId: t.windowId,
          tabId: t.id,
          tabIndex: t.index,
          title: t.title ?? "",
          url: t.url ?? "",
          active: !!t.active,
          pinned: !!t.pinned,
        })),
      };
    }
    case "close": {
      await chrome.tabs.remove(command.tabId);
      return { ok: true, closed: command.tabId };
    }
    case "activate": {
      await chrome.tabs.update(command.tabId, { active: true });
      await chrome.windows.update(command.windowId, { focused: true });
      return { ok: true, focused: command.tabId };
    }
    case "new_tab": {
      const tab = await chrome.tabs.create({ url: command.url });
      return { ok: true, tabId: tab.id, windowId: tab.windowId };
    }
    case "group": {
      // Create (or extend) a tab group. If groupId is provided we add to
      // it; otherwise a new group is created from the given tabIds.
      const createProps = command.groupId
        ? undefined
        : (command.windowId ? { windowId: command.windowId } : {});
      const groupId = await chrome.tabs.group({
        tabIds: command.tabIds,
        groupId: command.groupId,
        createProperties: createProps,
      });
      if (command.title || command.color) {
        await chrome.tabGroups.update(groupId, {
          title: command.title,
          color: command.color, // one of grey|blue|red|yellow|green|pink|purple|cyan|orange
        });
      }
      return { ok: true, groupId };
    }
    case "ungroup": {
      await chrome.tabs.ungroup(command.tabIds);
      return { ok: true };
    }
    case "reload": {
      // Fire-and-forget: the SW dies after this, the next alarm wakes a
      // fresh one. We don't try to respond because the runtime is gone.
      setTimeout(() => chrome.runtime.reload(), 50);
      return { ok: true, reloading: true };
    }
    default:
      throw new Error("unknown command type: " + command.type);
  }
}

async function tick() {
  try {
    const res = await fetch(`${BRIDGE}/next`, { method: "GET", cache: "no-store" });
    backoffMs = 1000;
    if (res.status === 204) return; // long-poll timeout, reconnect
    if (!res.ok) throw new Error(`bridge next returned ${res.status}`);
    const { id, command } = await res.json();
    let result, error;
    try {
      result = await handle(command);
    } catch (e) {
      error = e?.message || String(e);
    }
    await fetch(`${BRIDGE}/result/${id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ result, error }),
    });
  } catch (e) {
    console.warn("[gideon-bridge]", e);
    await new Promise((r) => setTimeout(r, backoffMs));
    backoffMs = Math.min(backoffMs * 2, 15_000);
  }
}

async function loop() {
  // Run forever while the service worker is alive. If the SW is killed,
  // chrome.alarms (below) wakes it up and this runs again from the top.
  // eslint-disable-next-line no-constant-condition
  while (true) {
    await tick();
  }
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create("gideon-wake", { periodInMinutes: 0.5 });
});
chrome.alarms.onAlarm.addListener(() => { /* wake-up only */ });
loop();
