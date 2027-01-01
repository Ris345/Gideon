import type { Request, Response } from "express";
import { reset, size } from "../conversation.js";
import { safetyGate } from "../safety.js";

export function resetHistory(_req: Request, res: Response) {
  const was = size();
  reset();
  safetyGate.clear();
  res.json({ ok: true, cleared: was });
}
