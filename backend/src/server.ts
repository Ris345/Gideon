import cors from "cors";
import express from "express";
import multer from "multer";
import { config } from "./config.js";
import { tts } from "./routes/tts.js";
import { stt } from "./routes/stt.js";
import { chat } from "./routes/chat.js";
import { converse } from "./routes/converse.js";
import { resetHistory } from "./routes/reset.js";
import { usage } from "./routes/usage.js";
import { initMcp } from "./mcp/client.js";
import { checkGoogleCreds } from "./auth/health.js";

const app = express();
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

app.listen(config.port, async () => {
  console.log(`[backend] http://localhost:${config.port}`);
  checkGoogleCreds();
  // Boot MCP servers in the background — a hung server shouldn't block the API.
  initMcp().catch((err) => console.error("[mcp] init failed:", err));
});
