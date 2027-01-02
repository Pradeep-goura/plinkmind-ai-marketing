// Starts a clean production server for browser tests. Works on Windows, macOS and Linux.
import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import path from "node:path";

const [dataDir, port] = process.argv.slice(2);
rmSync(dataDir, { recursive: true, force: true });

const next = path.join("node_modules", "next", "dist", "bin", "next");
const child = spawn(process.execPath, [next, "start", "-p", port], { stdio: "inherit" });
child.on("exit", (code) => process.exit(code ?? 0));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill());
