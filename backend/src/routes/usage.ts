import type { Request, Response } from "express";
import { snapshot } from "../usage.js";

export function usage(_req: Request, res: Response) {
  res.json(snapshot());
}
