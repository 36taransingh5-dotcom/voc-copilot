// List the model IDs your key can use, so you can pick VOC_MODEL. Prints IDs only.
import OpenAI from "openai";
import Anthropic from "@anthropic-ai/sdk";
import { PROVIDER, MODEL } from "../lib/analyse.js";

const ids = [];
if (PROVIDER === "openai") for await (const m of new OpenAI().models.list()) ids.push(m.id);
else for await (const m of new Anthropic().models.list()) ids.push(m.id);
ids.sort();
console.log(`Provider: ${PROVIDER}. Current model: ${MODEL} (${ids.includes(MODEL) ? "available" : "NOT in your list"})`);
console.log(ids.join("\n"));
