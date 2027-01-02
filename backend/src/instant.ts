/**
 * Simple requests answered without calling Claude: faster, and free apart from
 * speech. Patterns must match the WHOLE sentence, so anything with extra detail
 * ("open my Gmail in Chrome") still goes to Claude. Returning null also means
 * "let Claude handle it".
 */
type RunTool = (name: string, input: Record<string, unknown>) => Promise<string>;
type Result = Record<string, unknown>;

const APPS: Record<string, string> = {
  notes: "Notes", reminders: "Reminders", messages: "Messages", finder: "Finder", terminal: "Terminal",
  safari: "Safari", chrome: "Google Chrome", "google chrome": "Google Chrome", slack: "Slack",
  spotify: "Spotify", "apple music": "Music", preview: "Preview", photos: "Photos", zoom: "zoom.us",
  discord: "Discord", notion: "Notion", "system settings": "System Settings",
  "vs code": "Visual Studio Code", "visual studio code": "Visual Studio Code",
};

export function normalize(text: string): string {
  return text.toLowerCase().replace(/[’]/g, "'").replace(/[^a-z0-9'% ]/g, " ").replace(/\s+/g, " ").trim()
    .replace(/^((hey|hi|ok|okay|so|um) )*(gideon )?/, "")
    .replace(/^((can|could|would|will) you )?(please )?/, "")
    .replace(/( (please|now|right now|for me|gideon|thanks|thank you))+$/, "");
}

export async function instantReply(text: string, runTool: RunTool, now = new Date()): Promise<string | null> {
  const t = normalize(text);
  const call = async (name: string, input: Result = {}): Promise<Result | null> => {
    try {
      const r = JSON.parse(await runTool(name, input));
      return r?.ok ? r : null;
    } catch { return null; }
  };
  const done = async (name: string, input: Result, reply: string) => ((await call(name, input)) ? reply : null);

  if (/^(what time is it|what's the time|what is the time|tell me the time)$/.test(t)) {
    return `It's ${now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}, Ris.`;
  }
  if (/^(what's|what is) (today's date|the date|the date today)$|^what day is (it|today|it today)$/.test(t)) {
    return `It's ${now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}, Ris.`;
  }
  if (/^(thanks|thank you|thank you so much|thanks a lot)$/.test(t) || (t === "" && /thank/i.test(text))) return "Anytime, Ris.";

  // Volume
  if (/^mute( (it|the sound|the volume|my mac))?$/.test(t)) return done("set_mute", { muted: true }, "Muted.");
  if (/^unmute( (it|the sound|the volume|my mac))?$/.test(t)) return done("set_mute", { muted: false }, "Sound's back on, Ris.");
  const level = t.match(/^(?:set|turn|put) (?:the )?volume (?:up |down )?to (\d{1,3}) ?(?:%|percent)?$/);
  if (level && Number(level[1]) <= 100) return done("set_volume", { level: Number(level[1]) }, `Volume's at ${level[1]} percent.`);
  const step = t.match(/^(?:turn )?(?:(?:it|the volume|volume) (up|down)|(up|down) the volume)(?: a (?:bit|little))?$/);
  if (step) {
    const current = Number((await call("get_volume"))?.volume);
    if (!Number.isFinite(current)) return null;
    const next = Math.max(0, Math.min(100, current + ((step[1] ?? step[2]) === "up" ? 15 : -15)));
    return done("set_volume", { level: next }, `Volume's at ${next} percent.`);
  }

  // Apple Music, only if it is what's actually playing: otherwise "the music" is
  // probably a browser tab, and Claude can work that out.
  const music = /^(pause|stop) (the )?(music|song)$/.test(t) ? "music_pause"
    : /^(next (song|track)|skip( (this|the))? ?(song|track|one)?)$/.test(t) ? "music_next"
    : /^(what's playing|what song is (this|playing)|what is playing)$/.test(t) ? "music_now_playing" : null;
  if (music) {
    const track = await call("music_now_playing");
    if (track?.state !== "playing") return null;
    if (music === "music_now_playing") return `That's ${track.track ?? track.name} by ${track.artist}, Ris.`;
    return done(music, {}, music === "music_pause" ? "Paused." : "Skipped.");
  }

  const app = APPS[t.match(/^(?:open|launch|start)(?: up)? (?:the )?(.+?)(?: app)?$/)?.[1] ?? ""];
  if (app) return done("open_app", { name: app }, `Opening ${app === "zoom.us" ? "Zoom" : app}.`);
  return null;
}
