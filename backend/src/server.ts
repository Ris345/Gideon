import cors from "cors";
import express from "express";
import multer from "multer";
import { watch } from "node:fs";
import { resolve } from "node:path";
import { config } from "./config.js";
import { tts } from "./routes/tts.js";
import { stt } from "./routes/stt.js";
import { chat } from "./routes/chat.js";
import { converse } from "./routes/converse.js";
import { resetHistory } from "./routes/reset.js";
import { usage } from "./routes/usage.js";
import { feedback } from "./feedback.js";
import { initMcp } from "./mcp/client.js";
import { checkGoogleCreds } from "./auth/health.js";
import { nextCommandHandler, resultHandler, enqueueCommand, extensionAlive } from "./chrome-bridge.js";

const app = express();
// The chrome extension needs to hit these endpoints; its origin is
// chrome-extension://<id>, which cors treats as opaque. Allow any origin
// for the bridge routes only.
app.use("/api/chrome", cors());
app.use(cors({ origin: ["http://localhost:5173"] }));
app.use(express.json({ limit: "8mb" })); // room for base64-encoded webcam frames

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", phase: 3 });
});

app.post("/api/tts", tts);
app.post("/api/stt", upload.single("audio"), stt);
app.post("/api/chat", chat);
app.post("/api/converse", converse);
app.post("/api/reset", resetHistory);
app.get("/api/usage", usage);
app.post("/api/feedback", feedback);
app.get("/api/chrome/next", nextCommandHandler);
app.post("/api/chrome/result/:id", resultHandler);

app.listen(config.port, async () => {
  console.log(`[backend] http://localhost:${config.port}`);
  checkGoogleCreds();
  // Boot MCP servers in the background — a hung server shouldn't block the API.
  initMcp().catch((err) => console.error("[mcp] init failed:", err));
  watchExtensionForReload();
});

// Watch the Chrome extension for code changes and tell it to reload itself.
// Manifest permission additions still require a one-click approval in
// chrome://extensions (Chrome security model), but any background.js edit
// flows through transparently — no user action.
function watchExtensionForReload() {
  const extDir = resolve(process.cwd(), "..", "extension");
  let scheduled: NodeJS.Timeout | null = null;
  try {
    watch(extDir, { recursive: true }, (_event, filename) => {
      if (!filename || !/\.(js|json|html|css)$/.test(filename)) return;
      if (scheduled) return;
      scheduled = setTimeout(async () => {
        scheduled = null;
        if (!extensionAlive()) return;
        try {
          await enqueueCommand({ type: "reload" });
          console.log(`[chrome-bridge] extension reloaded (triggered by ${filename})`);
        } catch (err) {
          console.warn(`[chrome-bridge] auto-reload failed:`, (err as Error).message);
        }
      }, 400); // debounce — editors often fire multiple events per save
    });
    console.log(`[chrome-bridge] watching ${extDir} for auto-reload`);
  } catch (err) {
    console.warn(`[chrome-bridge] could not watch extension dir:`, (err as Error).message);
  }
}
