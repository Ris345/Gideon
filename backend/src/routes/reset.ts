import type { Request, Response } from "express";
import { reset, size } from "../conversation.js";

export function resetHistory(_req: Request, res: Response) {
  const was = size();
  reset();
  res.json({ ok: true, cleared: was });
}
