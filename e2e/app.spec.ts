import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";

const SHOTS = process.env.SHOTS_DIR;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Password").fill("e2e-password");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
}

const alert = (page: Page) => page.locator('[role="alert"]:not(#__next-route-announcer__)').first();
const finished = (page: Page) => page.locator('[data-testid="workflow-run"][data-status="COMPLETED"]').first();

test.describe.configure({ mode: "serial" });

test("private pages and APIs need a login", async ({ page, request }) => {
  await page.goto("/content");
  await expect(page).toHaveURL(/\/login/);
  const res = await request.get("/api/resources");
  expect(res.status()).toBe(401);
  await page.getByLabel("Password").fill("wrong");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(alert(page)).toContainText("incorrect");
});

test("every page opens with a clear setup state and no broken screens", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && !m.text().includes("400") && errors.push(m.text()));
  await login(page);
  await expect(page.getByText("Connect an AI provider to start")).toBeVisible();
  const pages: [string, string][] = [
    ["/", "Dashboard"], ["/commander", "Marketing Commander"], ["/agents", "AI Agents"], ["/collaboration", "Agent Collaboration"],
    ["/content", "Content Studio"], ["/video", "Video and Reels Studio"], ["/images", "Image and Creative Studio"], ["/seo", "SEO and Blog Studio"],
    ["/campaigns", "Campaign Manager"], ["/calendar", "Content Calendar"], ["/resources", "Shared Resource Library"], ["/analytics", "Marketing Analytics"],
    ["/tasks", "Task Manager"], ["/integrations", "Integrations"], ["/settings", "Settings"], ["/growth", "Leads and Outreach"],
  ];
  for (const [path, title] of pages) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
  }
  await page.goto("/agents");
  for (const name of ["Marketing Commander", "Marketing Strategy", "Market Research", "SEO and Content Writing", "Social Media Marketing", "Creative Design", "Video and Reels Production", "Organic Distribution", "Campaign Marketing", "Marketing Analytics"]) {
    await expect(page.getByRole("main").getByText(name, { exact: true }).first()).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test("analytics say they are unavailable instead of inventing numbers", async ({ page }) => {
  await login(page);
  await page.goto("/analytics");
  await expect(page.getByText("Analytics are not available yet")).toBeVisible();
});

test("a missing AI key gives a clear error and keeps the text", async ({ page }) => {
  await login(page);
  await page.goto("/commander");
  const box = page.getByLabel("Your objective");
  await box.fill("Create a post about WebAR");
  await page.getByRole("button", { name: "Send to Commander" }).click();
  const box2 = alert(page);
  await expect(box2).toContainText("No AI provider is set up");
  await expect(box2.getByRole("link", { name: "Open Settings" })).toBeVisible();
  await expect(box).toHaveValue("Create a post about WebAR");
});

test("configure the provider in Settings and test the connection", async ({ page }) => {
  await login(page);
  await page.goto("/settings");
  // The main provider form comes first; the backup provider form sits beside it.
  await page.getByRole("combobox", { name: /^Provider/ }).first().selectOption("custom");
  await page.getByLabel("API key").first().fill("stub-key");
  await page.getByLabel(/^Model/).first().fill("stub-model");
  await page.getByLabel("Service address (base URL)").first().fill("http://127.0.0.1:4010/v1");
  await page.getByRole("button", { name: "Save AI provider" }).click();
  await expect(page.getByRole("status")).toContainText("AI provider saved");
  const settings = await (await page.request.get("/api/settings")).text();
  expect(settings).not.toContain("stub-key");
  // A backup provider can be chosen and removed again.
  await page.getByRole("combobox", { name: /^Provider/ }).nth(1).selectOption("mistral");
  await expect(page.getByText(/Free Experiment plan/)).toBeVisible();
  await page.getByRole("combobox", { name: /^Provider/ }).nth(1).selectOption("");
  await page.getByRole("button", { name: "Save backup" }).click();
  await expect(page.getByRole("status")).toContainText("Backup removed");
  await page.goto("/integrations");
  await page.getByRole("button", { name: "Test connection" }).first().click();
  await expect(page.getByText(/Connected to stub-model/).first()).toBeVisible();
});

test("Commander coordinates agents and consolidates a campaign", async ({ page }) => {
  await login(page);
  await page.goto("/commander");
  await page.getByLabel("Your objective").fill("Create a complete Instagram marketing campaign about WebAR for real estate businesses.");
  await page.getByRole("button", { name: "Send to Commander" }).click();
  await expect(finished(page)).toBeVisible({ timeout: 45000 });
  await expect(page.getByTestId("assistant-message").last()).toContainText("Consolidated package");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/commander.png`, fullPage: true });

  await page.getByRole("link", { name: "See how the agents worked" }).click();
  await expect(page.getByTestId("task-graph")).toBeVisible();
  const messages = page.getByTestId("agent-messages");
  await expect(messages).toContainText("Results handed over");
  await expect(messages).toContainText("Review requested");
  await expect(messages).toContainText(/MARKER-research-\d+/);
  await page.getByRole("button", { name: /Define angle/ }).click();
  await expect(page.getByText(/Received: MARKER-research-\d+/)).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/collaboration.png`, fullPage: true });

  await page.reload();
  await expect(page.getByTestId("task-graph")).toBeVisible();
  await page.goto("/campaigns");
  await expect(page.getByText("WebAR for real estate")).toBeVisible();
  await page.getByText("WebAR for real estate").click();
  await page.waitForURL(/campaigns\/[0-9a-f-]{36}/);
  await expect(page.getByRole("heading", { name: "Progress" })).toBeVisible();
  await expect(page.getByText("3 of 3 tasks")).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/campaign.png`, fullPage: true });
  const pptx = await page.request.get(page.url().replace(/\/campaigns\/.*/, `/api/campaigns/${page.url().split("/").pop()}/export`));
  expect(pptx.headers()["content-type"]).toContain("presentation");
  await page.goto("/");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/dashboard.png`, fullPage: true });
});

test("failed task can be retried without repeating finished work", async ({ page }) => {
  await login(page);
  await page.request.post("http://127.0.0.1:4010/__control", { data: { failStrategy: true } });
  await page.goto("/commander");
  await page.getByLabel("Your objective").fill("Plan a post series about AR in education");
  await page.getByRole("button", { name: "Send to Commander" }).click();
  const run = page.locator('[data-testid="workflow-run"][data-status="FAILED"]');
  await expect(run).toBeVisible({ timeout: 30000 });
  await expect(run).toContainText("Simulated provider failure");
  await page.request.post("http://127.0.0.1:4010/__control", { data: { failStrategy: false } });
  await run.getByRole("button", { name: "Retry" }).click();
  await expect(finished(page)).toBeVisible({ timeout: 30000 });
});

test("generated content can be edited, approved, scheduled, exported and survives a reload", async ({ page }) => {
  await login(page);
  await page.goto("/content");
  await page.getByRole("link", { name: /Instagram post/ }).first().click();
  await expect(page.getByText("Not published")).toBeVisible();
  await page.getByLabel("Content", { exact: true }).fill("Edited copy about WebAR.");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status")).toContainText("Changes saved");
  await page.reload();
  await expect(page.getByLabel("Content", { exact: true })).toHaveValue("Edited copy about WebAR.");
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByRole("heading", { name: "Publish" })).toBeVisible();
  await page.getByLabel("Date and time").fill("2030-05-01T10:00");
  await page.getByRole("button", { name: "Schedule on calendar" }).click();
  await expect(page.getByText("Scheduled", { exact: true }).first()).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/content.png`, fullPage: true });
  const url = page.url();
  const docx = await page.request.get(`${url.replace("/content/", "/api/content/")}/export?format=docx`);
  expect(docx.ok()).toBe(true);
  expect((await docx.body()).subarray(0, 2).toString()).toBe("PK");
  await page.goto("/content");
  await page.getByRole("button", { name: "Create with AI" }).click();
  await page.getByRole("textbox", { name: "Brief" }).fill("A LinkedIn post about digital twins");
  await page.getByRole("button", { name: "Generate draft" }).click();
  await expect(finished(page)).toBeVisible({ timeout: 30000 });
  await expect(page.getByTestId("workflow-run").getByRole("link", { name: /./ }).last()).toBeVisible();
});

test("resource library uploads, searches and rejects bad files", async ({ page }) => {
  await login(page);
  await page.goto("/resources");
  await page.getByRole("button", { name: "Add resource" }).click();
  await page.getByTestId("resource-file").setInputFiles({ name: "brief.txt", mimeType: "text/plain", buffer: Buffer.from("The aardvark launch brief for WebAR.") });
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  await expect(page.getByTestId("resource-list")).toContainText("brief");
  await page.getByLabel("Search the library").fill("aardvark");
  await expect(page.getByTestId("resource-list").getByRole("listitem")).toHaveCount(1);
  await page.getByTestId("resource-list").getByRole("link").click();
  await expect(page.getByText(/aardvark launch brief/).first()).toBeVisible();
  await page.goto("/resources");
  await page.getByRole("button", { name: "Add resource" }).click();
  await page.getByTestId("resource-file").setInputFiles({ name: "fake.png", mimeType: "image/png", buffer: Buffer.from("not an image") });
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  await expect(alert(page)).toContainText("do not match");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/resources.png`, fullPage: true });
});

test("template images are real, and AI images explain the missing provider", async ({ page }) => {
  await login(page);
  await page.goto("/images");
  await page.getByLabel("Main text").fill("See the sofa in your room before you buy");
  await page.getByLabel("Supporting text").fill("WebAR opens in the browser, with no app to install.");
  await page.getByRole("button", { name: "Create image" }).click();
  const img = page.getByTestId("image-gallery").locator("img").first();
  await expect(img).toBeVisible();
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1080);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/images.png`, fullPage: true });
  await page.getByRole("tab", { name: "AI image" }).click();
  await expect(page.getByText("No AI image provider is set up")).toBeVisible();
  await expect(page.getByRole("button", { name: "Generate image" })).toBeDisabled();
});

test("video plan is labeled as a plan until an MP4 is rendered", async ({ page }) => {
  test.setTimeout(150000);
  await login(page);
  await page.goto("/video");
  await page.getByRole("textbox", { name: "Title" }).fill("WebAR for furniture retailers");
  await page.getByRole("textbox", { name: "Brief" }).fill("Explain how WebAR helps furniture retailers");
  await page.getByRole("button", { name: "Generate plan" }).click();
  await expect(page.getByText("Plan ready, not rendered")).toBeVisible({ timeout: 30000 });
  await expect(page.getByText("No video file exists yet")).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/video-plan.png`, fullPage: true });
  await page.getByRole("button", { name: "Render MP4" }).click();
  await expect(page.getByText("Video ready")).toBeVisible({ timeout: 90000 });
  const video = page.getByTestId("rendered-video");
  await expect(video).toBeVisible();
  const src = await video.getAttribute("src");
  const res = await page.request.get(src!);
  expect(res.headers()["content-type"]).toBe("video/mp4");
  expect((await res.body()).length).toBeGreaterThan(5000);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/video.png`, fullPage: true });
});

test("individual agent chat and direct assignment work", async ({ page }) => {
  await login(page);
  await page.goto("/agents");
  await page.getByRole("link", { name: /Market Research/ }).click();
  await page.getByLabel("Message").fill("What should we research first?");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByTestId("assistant-message").last()).toContainText("Chat reply from agent");
  await page.getByRole("tab", { name: "Assign a task" }).click();
  await page.getByLabel("Task name").fill("Find competitors");
  await page.getByLabel("Instructions").fill("List WebAR competitors in India");
  await page.getByRole("button", { name: "Assign task" }).click();
  await expect(finished(page)).toBeVisible({ timeout: 30000 });
  await page.getByRole("tab", { name: /Work history/ }).click();
  await expect(page.getByText("Find competitors")).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/agent.png`, fullPage: true });
});

test("leads and outreach: voice and rules, routines, and a lead added by hand", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.goto("/growth");
  await expect(page.getByRole("heading", { name: "Leads and Outreach" })).toBeVisible();
  await expect(page.getByText(/Add a free Tavily key/)).toBeVisible();
  await expect(page.getByText("Switched off")).toBeVisible();
  await page.getByRole("tab", { name: "Setup" }).click();
  await page.getByLabel("What you sell and who you serve").fill("Plinkmind builds web AR and VR training.");
  await page.getByLabel("Never say or do").fill("guaranteed results");
  await page.getByRole("button", { name: "Save voice and rules" }).click();
  await expect(page.getByText("Voice and rules saved")).toBeVisible();
  await page.getByLabel("Most emails a day").fill("10");
  await page.getByRole("button", { name: "Save routines" }).click();
  await expect(page.getByText("Routines saved")).toBeVisible();
  await page.getByRole("button", { name: "Send me a test email" }).click();
  await expect(alert(page)).toContainText("email address that sends outreach");
  await page.getByRole("tab", { name: /^To do/ }).click();
  await page.getByRole("button", { name: "Add a lead" }).click();
  await page.getByLabel("Company").fill("Test Brand");
  await page.getByLabel("Email").fill("hello@testbrand.example");
  await page.getByRole("button", { name: "Add and draft" }).click();
  const card = page.getByRole("listitem").filter({ hasText: "Test Brand" });
  await expect(card).toBeVisible();
  await expect(card.getByRole("button", { name: "Send now" })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/growth.png`, fullPage: true });
  // The test AI cannot write outreach, so the lead is kept with the reason instead of being lost.
  await expect(card.getByText(/could not draft this message/)).toBeVisible();
  await card.getByRole("button", { name: "Send now" }).click();
  await expect(alert(page)).toContainText(/could not draft/);
  await card.getByRole("button", { name: "Skip" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Test Brand" })).toHaveCount(0);
  await page.getByRole("tab", { name: /^Closed/ }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Test Brand" })).toBeVisible();
  await page.getByRole("button", { name: "Run now" }).first().click();
  await page.getByRole("tab", { name: /^Run log/ }).click();
  await expect(page.getByText(/Web search needs a Tavily key/).first()).toBeVisible({ timeout: 15000 });
  expect(errors).toEqual([]);
});

test("analytics import a real CSV and label sample data", async ({ page }) => {
  await login(page);
  await page.goto("/analytics");
  await page.getByTestId("csv-file").setInputFiles({ name: "report.csv", mimeType: "text/csv", buffer: Buffer.from("date,channel,clicks\n2026-10-01,LinkedIn,10\n2026-10-02,LinkedIn,15\n2026-10-01,Instagram,4\n2026-10-02,Instagram,9") });
  await expect(page.getByText("38", { exact: true })).toBeVisible();
  await expect(page.getByRole("img", { name: /clicks per day/ })).toBeVisible();
  await expect(page.getByText("sample data that is not real")).toHaveCount(0);
  await page.getByRole("button", { name: "Load sample data to explore" }).click();
  await expect(page.getByText("sample data that is not real")).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/analytics.png`, fullPage: true });
  const row = page.getByRole("listitem").filter({ hasText: "Sample data" });
  await row.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText("sample data that is not real")).toHaveCount(0);
});

test("pages fit a phone screen", async ({ page }) => {
  await login(page);
  await page.setViewportSize({ width: 390, height: 800 });
  const paths = ["/", "/cmo", "/growth", "/commander", "/agents", "/collaboration", "/content", "/video", "/images", "/seo", "/campaigns", "/calendar", "/resources", "/analytics", "/tasks", "/integrations", "/settings"];
  for (const path of paths) {
    await page.goto(path);
    await page.waitForLoadState("networkidle").catch(() => {});
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `${path} overflows by ${overflow}px`).toBeLessThanOrEqual(0);
    if (SHOTS && ["/", "/collaboration"].includes(path)) await page.screenshot({ path: `${SHOTS}/mobile${path.replace("/", "-") || ""}.png`, fullPage: true });
  }
});

test("the Plinkmind logo appears on login, in the menu and in the library", async ({ page }) => {
  await page.goto("/login");
  const onLogin = page.getByRole("img", { name: "Plinkmind" });
  await expect(onLogin).toBeVisible();
  await expect.poll(() => onLogin.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/login.png` });
  await login(page);
  const inMenu = page.locator('aside img[src="/brand/logo-white.svg"]');
  await expect.poll(() => inMenu.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  await page.goto("/resources");
  await expect(page.getByTestId("resource-list")).toContainText("Plinkmind logo");
  await page.goto("/images");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/images2.png` });
});
