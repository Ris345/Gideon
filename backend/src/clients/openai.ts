import OpenAI from "openai";
import { config } from "../config.js";

let client: OpenAI | null = null;

export function openai(): OpenAI {
  if (!client) {
    client = new OpenAI({ apiKey: config.require("OPENAI_API_KEY") });
  }
  return client;
}
