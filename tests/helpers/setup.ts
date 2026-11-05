import { startStubLlm, defaultBrain } from "./stub-llm.mjs";
import { getDb, schema } from "@/db";
import { setSetting } from "@/lib/settings";

export { defaultBrain };

export async function setupStub() {
  const stub = await startStubLlm();
  await getDb();
  process.env.LLM_PROVIDER = "custom";
  process.env.LLM_API_KEY = "stub-key";
  process.env.LLM_MODEL = "stub-model";
  process.env.LLM_BASE_URL = stub.url;
  return stub;
}

export async function clearLlmEnv() {
  delete process.env.LLM_PROVIDER;
  delete process.env.LLM_API_KEY;
  delete process.env.LLM_MODEL;
  delete process.env.LLM_BASE_URL;
  await setSetting("llm", {});
}

export { schema };
