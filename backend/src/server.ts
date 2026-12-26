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

const app = express();
app.use(cors({ origin: ["http://localhost:5173"] }));
app.use(express.json({ limit: "1mb" }));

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

app.listen(config.port, () => {
  console.log(`[backend] http://localhost:${config.port}`);
});
