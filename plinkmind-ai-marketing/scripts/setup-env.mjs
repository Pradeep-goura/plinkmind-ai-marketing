// Creates .env.local with a random login password and encryption secret.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const target = ".env.local";
if (existsSync(target)) {
  console.log(".env.local already exists. Nothing was changed.");
  process.exit(0);
}
const password = randomBytes(9).toString("base64url");
const secret = randomBytes(32).toString("hex");
const text = readFileSync(".env.example", "utf8")
  .replace("ADMIN_PASSWORD=change-me", `ADMIN_PASSWORD=${password}`)
  .replace("AUTH_SECRET=replace-with-a-long-random-string", `AUTH_SECRET=${secret}`);
writeFileSync(target, text, { mode: 0o600 });
console.log("Created .env.local");
console.log(`Your login password is: ${password}`);
console.log("You can change it later in .env.local.");
