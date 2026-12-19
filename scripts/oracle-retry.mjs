#!/usr/bin/env node
// Keeps asking Oracle Cloud for the free Ampere server until it is created.
// It runs "Apply" on your Resource Manager stack, waits for the result, and tries again a few minutes later
// whenever Oracle answers "Out of host capacity". Any other error stops it, so it never loops on a real problem.
//
// The stack's server must ask for no more than 2 OCPUs and 12 GB (the whole Always Free ARM allowance since 2026-06-15);
// try 1 OCPU / 6 GB first if capacity is short, then resize. This script does not change the size itself.
//
// Needs an API key in ~/.oci/config (Oracle console: your profile, API keys, Add API key).
// Usage: node scripts/oracle-retry.mjs [stack name] [minutes between tries]
//        node scripts/oracle-retry.mjs plinkmind-stack 3
import { appendFileSync, readFileSync } from "node:fs";
import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";

const STACK_NAME = process.argv[2] || "plinkmind-stack";
const WAIT_MINUTES = Math.max(1, Number(process.argv[3]) || 3);
const PROFILE = process.env.OCI_PROFILE || "DEFAULT";
const CONFIG_FILE = process.env.OCI_CONFIG_FILE || path.join(os.homedir(), ".oci", "config");
const LOG_FILE = path.join(os.homedir(), "oracle-retry.log");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function log(text) {
  const line = `[${new Date().toLocaleString()}] ${text}`;
  console.log(line);
  try {
    appendFileSync(LOG_FILE, `${line}\n`);
  } catch {
    /* logging to the file is optional */
  }
}
function stop(text) {
  log(`STOPPED: ${text}`);
  process.exit(1);
}

// ---- Reading ~/.oci/config ----

function readConfig() {
  let text;
  try {
    text = readFileSync(CONFIG_FILE, "utf8");
  } catch {
    stop(`No Oracle config found at ${CONFIG_FILE}. Create it first (see the setup steps).`);
  }
  const sections = {};
  let current = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const header = line.match(/^\[(.+)\]$/);
    if (header) {
      current = sections[header[1]] = {};
      continue;
    }
    const eq = line.indexOf("=");
    if (current && eq > 0) current[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
  }
  const cfg = sections[PROFILE];
  if (!cfg) stop(`The config file has no [${PROFILE}] section.`);
  for (const key of ["user", "fingerprint", "tenancy", "region", "key_file"]) {
    if (!cfg[key]) stop(`The config file is missing "${key}" in [${PROFILE}].`);
  }
  const keyPath = cfg.key_file.replace(/^~(?=$|[\\/])/, os.homedir());
  let pem;
  try {
    pem = readFileSync(keyPath, "utf8");
  } catch {
    stop(`The private key file was not found at ${keyPath}. Check key_file in the config.`);
  }
  let privateKey;
  try {
    privateKey = crypto.createPrivateKey({ key: pem, passphrase: cfg.pass_phrase || undefined });
  } catch (err) {
    stop(`The private key could not be read: ${err.message}`);
  }
  return { ...cfg, privateKey };
}

// ---- Signed requests (Oracle's HTTP signature, version 1) ----

let CFG;

async function oci(method, url, body) {
  const u = new URL(url);
  const headers = { date: new Date().toUTCString(), host: u.host };
  const signed = ["date", "(request-target)", "host"];
  let payload;
  if (body !== undefined) {
    payload = JSON.stringify(body);
    headers["x-content-sha256"] = crypto.createHash("sha256").update(payload).digest("base64");
    headers["content-type"] = "application/json";
    headers["content-length"] = String(Buffer.byteLength(payload));
    signed.push("x-content-sha256", "content-type", "content-length");
  }
  const signingString = signed
    .map((h) => (h === "(request-target)" ? `(request-target): ${method.toLowerCase()} ${u.pathname}${u.search}` : `${h}: ${headers[h]}`))
    .join("\n");
  const signature = crypto.sign("sha256", Buffer.from(signingString), CFG.privateKey).toString("base64");
  headers.authorization = `Signature version="1",keyId="${CFG.tenancy}/${CFG.user}/${CFG.fingerprint}",algorithm="rsa-sha256",headers="${signed.join(" ")}",signature="${signature}"`;
  delete headers.host; // fetch sets it itself, with the same value
  let res;
  try {
    res = await fetch(url, { method, headers, body: payload, signal: AbortSignal.timeout(60000) });
  } catch (err) {
    return { status: 0, json: null, text: `Network error: ${err.message}` };
  }
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* not JSON */
  }
  return { status: res.status, json, text };
}

const base = () => `https://resourcemanager.${CFG.region}.oci.oraclecloud.com/20180917`;

async function findStack() {
  const r = await oci("GET", `${base()}/stacks?compartmentId=${encodeURIComponent(CFG.tenancy)}&displayName=${encodeURIComponent(STACK_NAME)}`);
  if (r.status === 401) stop("Oracle rejected the API key (401). Check that the key was added in the console and that user, fingerprint and key_file match it.");
  if (r.status !== 200) stop(`Could not list stacks (${r.status}): ${r.text.slice(0, 300)}`);
  const stack = (r.json ?? []).find((s) => s.displayName === STACK_NAME && s.lifecycleState === "ACTIVE");
  if (!stack) stop(`No active stack named "${STACK_NAME}" in region ${CFG.region}. Check the name under Resource Manager, Stacks.`);
  return stack;
}

async function startApply(stackId, attempt) {
  for (;;) {
    const r = await oci("POST", `${base()}/jobs`, {
      stackId,
      displayName: `retry-apply-${attempt}`,
      jobOperationDetails: { operation: "APPLY", executionPlanStrategy: "AUTO_APPROVED" },
    });
    if (r.status === 200 || r.status === 201) return r.json;
    // Another job on this stack is still running: wait for it instead of failing.
    if (r.status === 409) {
      log("Another job is still running on this stack. Waiting 1 minute.");
      await sleep(60000);
      continue;
    }
    if (r.status === 429 || r.status === 0 || r.status >= 500) {
      log(`Oracle did not accept the request right now (${r.status || "network"}). Trying again in 2 minutes.`);
      await sleep(120000);
      continue;
    }
    stop(`Could not start the Apply job (${r.status}): ${r.text.slice(0, 400)}`);
  }
}

async function waitForJob(jobId) {
  for (;;) {
    await sleep(20000);
    const r = await oci("GET", `${base()}/jobs/${jobId}`);
    if (r.status !== 200) continue; // a hiccup: ask again
    const state = r.json?.lifecycleState;
    if (["SUCCEEDED", "FAILED", "CANCELED"].includes(state)) return r.json;
  }
}

async function errorLines(jobId) {
  const r = await oci("GET", `${base()}/jobs/${jobId}/logs?levelGreaterThanOrEqualTo=ERROR&limit=50`);
  return Array.isArray(r.json) ? r.json.map((e) => e.message ?? "").filter(Boolean) : [];
}

async function main() {
  CFG = readConfig();
  log(`Starting. Stack "${STACK_NAME}", region ${CFG.region}, a new try every ${WAIT_MINUTES} minutes after each failed one. Log: ${LOG_FILE}`);
  const stack = await findStack();
  log(`Found the stack (${stack.id.slice(-12)}).`);
  for (let attempt = 1; ; attempt++) {
    const job = await startApply(stack.id, attempt);
    log(`Try ${attempt}: Apply started. Waiting for Oracle...`);
    const done = await waitForJob(job.id);
    if (done.lifecycleState === "SUCCEEDED") {
      log(`SUCCESS on try ${attempt}! The server was created. Open Compute, then Instances, in the Oracle console to see its public IP.`);
      process.stdout.write("\u0007");
      process.exit(0);
    }
    const errors = await errorLines(job.id);
    const all = `${errors.join(" ")} ${done.failureDetails?.message ?? ""}`;
    if (/out of (host )?capacity/i.test(all)) {
      const wait = WAIT_MINUTES * 60000 + Math.floor(Math.random() * 30000);
      log(`Try ${attempt}: Out of host capacity. Trying again in about ${WAIT_MINUTES} minutes.`);
      await sleep(wait);
      continue;
    }
    if (/too ?many ?requests|429/i.test(all)) {
      log(`Try ${attempt}: Oracle asked to slow down. Waiting 15 minutes.`);
      await sleep(15 * 60000);
      continue;
    }
    stop(`Try ${attempt} failed for a different reason, so I stopped instead of looping:\n${(errors.length ? errors : [done.failureDetails?.message ?? "No reason given."]).slice(0, 8).join("\n")}`);
  }
}

main().catch((err) => stop(err?.stack ?? String(err)));
