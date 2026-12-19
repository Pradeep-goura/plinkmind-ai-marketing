// Creates .env.local with the owner's email, a random login password and an encryption secret.
// If .env.local already exists, it only adds ADMIN_EMAIL when that is missing.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";

const target = ".env.local";
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function askEmail() {
  const given = process.env.ADMIN_EMAIL?.trim();
  if (given && EMAIL.test(given)) return given.toLowerCase();
  if (!process.stdin.isTTY) {
    console.log("No ADMIN_EMAIL given. Run `npm run setup` in a terminal, or set ADMIN_EMAIL in .env.local yourself.");
    return "";
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    for (;;) {
      const answer = (await rl.question("Your email address (you log in with it): ")).trim();
      if (EMAIL.test(answer)) return answer.toLowerCase();
      console.log("That does not look like an email address. Try again.");
    }
  } finally {
    rl.close();
  }
}

if (existsSync(target)) {
  const text = readFileSync(target, "utf8");
  if (/^ADMIN_EMAIL=\s*\S/m.test(text)) {
    console.log(".env.local already exists. Nothing was changed.");
    process.exit(0);
  }
  // An older .env.local from before accounts: add the owner's email, keep everything else.
  const email = await askEmail();
  if (!email) process.exit(0);
  const updated = /^ADMIN_EMAIL=.*$/m.test(text) ? text.replace(/^ADMIN_EMAIL=.*$/m, `ADMIN_EMAIL=${email}`) : `ADMIN_EMAIL=${email}\n${text}`;
  writeFileSync(target, updated, { mode: 0o600 });
  console.log(`Added ADMIN_EMAIL to .env.local. Log in with ${email} and your existing password.`);
  process.exit(0);
}

const email = await askEmail();
const password = randomBytes(9).toString("base64url");
const secret = randomBytes(32).toString("hex");
const text = readFileSync(".env.example", "utf8")
  .replace(/^ADMIN_EMAIL=.*$/m, `ADMIN_EMAIL=${email}`)
  .replace("ADMIN_PASSWORD=change-me", `ADMIN_PASSWORD=${password}`)
  .replace("AUTH_SECRET=replace-with-a-long-random-string", `AUTH_SECRET=${secret}`);
writeFileSync(target, text, { mode: 0o600 });
console.log("Created .env.local");
if (email) console.log(`Log in with ${email}`);
console.log(`Your login password is: ${password}`);
console.log("You can change it later in .env.local.");
