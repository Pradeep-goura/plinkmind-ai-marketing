import { startStubSmtp } from "../tests/helpers/stub-smtp.mjs";
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { generate } from "otplib";
import { STUB_PASSCODE, startStubFreefield } from "../tests/helpers/stub-freefield.mjs";

const SHOTS = process.env.SHOTS_DIR;
// The owner's login, as playwright.config.ts gives it to the server.
const OWNER_EMAIL = "owner@e2e.test";
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(OWNER_EMAIL);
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
  await page.getByLabel("Email").fill(OWNER_EMAIL);
  await page.getByLabel("Password").fill("wrong");
  await page.getByRole("button", { name: "Log in" }).click();
  // The first login on a new server waits until its database is made.
  await expect(alert(page)).toContainText("incorrect", { timeout: 30000 });
});

test("the login page says what the product does, and links to sign-up", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("It does your marketing");
  await expect(page.getByText("Studies your market")).toBeVisible();
  for (const [name, width, height] of [["desktop", 1366, 768], ["phone", 390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await expect(page.getByRole("button", { name: "Log in" })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (SHOTS) {
      await page.waitForTimeout(2000);
      await page.screenshot({ path: `${SHOTS}/login-${name}.png` });
      await page.screenshot({ path: `${SHOTS}/login-${name}-full.png`, fullPage: true });
    }
  }
  await page.getByRole("link", { name: "Create an account" }).click();
  await expect(page.getByRole("button", { name: "Create account" })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/signup-phone.png`, fullPage: true });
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
    ["/tasks", "Task Manager"], ["/integrations", "Integrations"], ["/settings", "Settings"], ["/cmo", "Give a goal. The team does the rest."],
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

test("the weekly campaign opens with its ideas, and one week takes one campaign", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  const added = await page.request.post("/api/ads", { data: { url: "weekly.invalid", competitors: [] } });
  const { id } = await added.json().then((j) => j.data ?? j);
  await page.goto("/cmo?tab=week");
  await expect(page.getByRole("heading", { name: "One strong campaign a week" })).toBeVisible();
  await expect(page.getByText("No campaign yet", { exact: true })).toBeVisible();
  const first = await page.request.post("/api/cmo/weekly", { data: { adProjectId: id } });
  expect(first.ok()).toBe(true);
  const second = await page.request.post("/api/cmo/weekly", { data: { adProjectId: id } });
  expect(second.status()).toBe(409);
  // The website cannot be read, so the campaign stops and says why instead of inventing a company.
  await page.goto(`/cmo/week/${(await first.json()).id}`);
  await expect(page.getByText(/could not read weekly.invalid/).first()).toBeVisible({ timeout: 30000 });
  await expect(page.getByRole("button", { name: "Resume" })).toBeVisible();
  await page.goto("/cmo/week/not-a-campaign");
  await expect(page.getByText("Campaign not found")).toBeVisible();
  expect(errors).toEqual([]);
});

test("the CMO and Ember share one page, and voice and rules are saved for the whole team", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.goto("/cmo");
  await expect(page.getByRole("tab", { name: "Goals" })).toBeVisible();
  await expect(page.getByText("Makes the ads")).toBeVisible();
  await expect(page.getByRole("link", { name: "Ads Studio" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Leads and Outreach" })).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/cmo.png`, fullPage: true });
  // Old Ads Studio links still work.
  await page.goto("/ads");
  await expect(page).toHaveURL(/\/cmo\?tab=ads/);
  await expect(page.getByRole("heading", { name: "Ember makes the ads" })).toBeVisible();
  // A company added here can be picked for the next goal at once.
  const added = await page.request.post("/api/ads", { data: { url: "bakery.invalid", competitors: [] } });
  expect(added.ok()).toBe(true);
  const { id } = await added.json().then((j) => j.data ?? j);
  await page.goto(`/cmo?brand=${id}`);
  await expect(page.getByLabel("For", { exact: true })).toHaveValue(id);
  await expect(page.getByText("They never go on your own company's accounts")).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/cmo-brand.png`, fullPage: true });
  await page.goto("/ads");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/cmo-ads.png`, fullPage: true });
  await page.goto("/settings");
  await page.getByRole("tab", { name: /AI CMO/ }).click();
  await page.getByLabel("What you sell and who you serve").fill("Plinkmind builds web AR and VR training.");
  await page.getByLabel("Never say or do").fill("guaranteed results");
  await page.getByRole("button", { name: "Save voice and rules" }).click();
  await expect(page.getByText("Voice and rules saved")).toBeVisible();
  await page.reload();
  await page.getByRole("tab", { name: /AI CMO/ }).click();
  await expect(page.getByLabel("Never say or do")).toHaveValue("guaranteed results");
  expect(errors).toEqual([]);
});

test("a brand page shows the whole analysis, and only the website is asked for", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);
  await page.goto("/cmo?tab=ads");
  await expect(page.getByLabel("Website")).toBeVisible();
  await expect(page.getByLabel("Competitors (optional)")).toBeHidden();
  await page.getByText("I already know some competitors").click();
  await expect(page.getByLabel("Competitors (optional)")).toBeVisible();
  await expect(page.getByLabel("Your Instagram (optional)")).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/add-brand.png`, fullPage: true });

  const { id } = await page.request.post("/api/ads", { data: { url: "flow.invalid", competitors: [] } }).then((r) => r.json()).then((j) => j.data ?? j);
  await expect.poll(async () => (await page.request.get(`/api/ads/${id}`).then((r) => r.json())).project.status, { timeout: 30000 }).toBe("failed");
  // The test machine has no real website to read, so the page gets a finished analysis.
  await page.route(`**/api/ads/${id}`, async (route) => {
    const real = await (await route.fetch()).json();
    const at = new Date().toISOString();
    const brand = { name: "Acme Glow", url: "https://acme.test", oneLiner: "A vitamin C serum for dull skin.", products: ["Serum"], audience: "Adults", tone: ["warm"], valueProps: [], proofPoints: [], offers: [], avoid: [], palette: { primary: "#E4572E", ink: "#1B1B3A" } };
    const research = {
      full: true, at, personas: [], competitorAds: [], angles: [], gaps: [], sources: [], notes: ["Competitors were suggested by the AI. Check them."],
      market: { summary: "People want a short routine they can trust.", buyers: "Adults who read reviews first.", trends: ["Shorter routines"] },
      competitors: [{ name: "Rival Serum", url: "https://rival.test", checked: true, summary: "Sells one serum with a skin quiz.", strengths: ["A quiz that picks the product"], weaknesses: ["No prices on the page"], learn: "Offer a two-question quiz." }, { name: "Other Co", checked: false, positioning: "A larger skin care shop." }],
      swot: { strengths: ["One clear product"], weaknesses: ["No customer reviews"], opportunities: ["Quizzes are rare here"], threats: ["Many cheap sellers"] },
      marketing: { doingWell: ["The offer is clear in one line"], lacking: [{ what: "Customer reviews", who: "Rival Serum", fix: "Ask ten buyers for two sentences." }], fixFirst: "Collect ten reviews this week." },
      campaigns: [], position: "For busy adults, one serum instead of a shelf.", buyerQueries: [], leadQueries: [],
    };
    const market = { visibility: [{ at, asked: 2, seen: 1, queries: [{ query: "best vitamin c serum", rank: 4, competitors: ["Rival Serum"] }, { query: "serum for dull skin", rank: null, competitors: [] }] }], leads: { at, items: [{ name: "Skin Clinic", url: "https://clinic.test", why: "Sells skin care to the same buyers.", opener: "Hello, we make a vitamin C serum your clients may like." }] }, reports: [{ at, text: "A quiet week.\nNext: collect reviews.", numbers: [{ label: "Posts out", value: "3" }] }] };
    const website = { at, funnelGaps: [], seo: { score: 72, issues: [{ page: "/", problem: "The title is too short.", fix: "Use 30 to 60 characters." }], pages: [], answers: [{ area: "AEO", label: "A questions and answers section", ok: false, fix: "Add a short FAQ." }, { area: "AIO", label: "Search and AI crawlers may read the site", ok: true, fix: "" }], fixes: { title: "Acme Glow | Vitamin C serum for dull skin", description: "A serum.", h1: "Vitamin C serum", answer: "Acme Glow makes a serum.", faq: [{ q: "How do I use it?", a: "Two drops each morning." }] } } };
    const flow = real.flow.map((s: { state: string }, i: number) => (i < 6 ? { ...s, state: "done" } : s));
    await route.fulfill({ json: { ...real, project: { ...real.project, name: "Acme Glow", status: "ready", error: null, brand, research, market }, website, flow } });
  });
  await page.goto(`/ads/${id}`);
  await expect(page.getByRole("tab", { name: "Analysis" })).toHaveAttribute("aria-selected", "true");
  for (const text of ["Top 5 competitors", "Where you lack", "What you do well", "Collect ten reviews this week.", "you are number 4", "Skin Clinic", "Two drops each morning.", "A quiet week."]) await expect(page.getByText(text).first()).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/analysis.png`, fullPage: true });
  await page.setViewportSize({ width: 375, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test("the calendar shows each ad's face and type, and filters by type", async ({ page }) => {
  await login(page);
  const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  await page.route("**/api/resources/face/file", (route) => route.fulfill({ body: pixel, contentType: "image/png" }));
  const at = new Date().toISOString();
  const item = (id: string, title: string, contentType: string, more = {}) => ({ id, title, contentType, platform: "Meta ads", publicationStatus: "scheduled", scheduledFor: at, publishedAt: null, href: "/cmo", brand: "Acme", ...more });
  await page.route("**/api/calendar?*", (route) => route.fulfill({ json: { dated: [item("1", "Glow in the morning", "ad: creator video", { face: "Maya", picture: "/api/resources/face/file" }), item("2", "A plain post", "image")], unscheduled: [] } }));
  await page.goto("/calendar");
  await expect(page.getByText("Ad: creator video: Glow in the morning")).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/calendar.png`, fullPage: true });
  await page.getByRole("tab", { name: "List" }).click();
  await expect(page.getByText(/face: Maya/)).toBeVisible();
  await page.getByLabel("Type").selectOption("image");
  await expect(page.getByText("A plain post")).toBeVisible();
  await expect(page.getByText("Glow in the morning")).toBeHidden();
});

test("a brand learns from Instagram accounts and keeps an editable style guide", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => d.accept());
  await login(page);
  // The accounts can be given while the brand is added.
  const added = await page.request.post("/api/ads", { data: { url: "style.invalid", competitors: [], instagram: "@mybrand", references: ["https://www.instagram.com/nothing/"] } });
  expect(added.ok()).toBe(true);
  const { id } = await added.json().then((j) => j.data ?? j);
  await expect.poll(async () => (await page.request.get(`/api/ads/${id}`).then((r) => r.json())).project.status, { timeout: 30000 }).toBe("failed");
  await page.goto(`/ads/${id}`);
  await page.getByRole("tab", { name: "Instagram style" }).click();
  await expect(page.getByLabel("Your Instagram (optional)")).toHaveValue("mybrand");
  await expect(page.getByLabel("Reference account 1", { exact: true })).toHaveValue("nothing");
  await expect(page.getByRole("button", { name: "Study now" })).toBeDisabled();

  // A post link is refused with a reason, and a profile link is tidied into its name.
  await page.getByRole("button", { name: "Add an account" }).click();
  await page.getByLabel("Reference account 2", { exact: true }).fill("https://www.instagram.com/p/ABC/");
  await page.getByRole("button", { name: "Save accounts" }).click();
  await expect(page.getByText(/instagram\.com\/p\/ABC/).first()).toBeVisible();
  await page.getByLabel("Reference account 2", { exact: true }).fill("https://www.instagram.com/apple/");
  await page.getByRole("button", { name: "Save accounts" }).click();
  await expect(page.getByLabel("Reference account 2", { exact: true })).toHaveValue("apple");

  const picture = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  await page.getByLabel("Add screenshots of @nothing").setInputFiles([{ name: "a.png", mimeType: "image/png", buffer: picture }]);
  await expect(page.getByAltText("Screenshot 1 of @nothing")).toBeVisible();
  await page.getByRole("button", { name: "Study now" }).click();
  await expect(page.getByText("One calm subject in soft light.")).toBeVisible({ timeout: 30000 });
  await expect(page.getByText("from your screenshots")).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/instagram-style.png`, fullPage: true });

  await page.getByRole("button", { name: "Edit guide" }).click();
  await page.getByRole("textbox", { name: "Captions", exact: true }).fill("Two short lines");
  await page.getByRole("combobox", { name: "Text layout", exact: true }).selectOption("quiet");
  await page.getByRole("button", { name: "Save guide" }).click();
  await expect(page.getByText("Two short lines")).toBeVisible();
  await page.getByLabel("Agents follow this guide").click();
  await expect(page.getByText("The guide is off")).toBeVisible();
  await page.reload();
  await page.getByRole("tab", { name: "Instagram style" }).click();
  await expect(page.getByLabel("Agents follow this guide")).not.toBeChecked();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/instagram-style-phone.png`, fullPage: true });
  expect(errors).toEqual([]);
});

test("voice-over asks for its one-time download before it can be used", async ({ page }) => {
  test.skip(Boolean(process.env.E2E_VOICE_DIR), "The voice files are here.");
  await login(page);
  await page.goto("/settings");
  await page.getByRole("tab", { name: /Images, video/ }).click();
  await expect(page.getByRole("button", { name: "Download voice files" })).toBeVisible();
  const res = await page.request.post("/api/voice", { data: { voice: "af_heart" } });
  expect(res.status()).toBe(400);
});

test("Buffer takes a checked key, and a channel belongs to one company", async ({ page }) => {
  await login(page);
  const added = await page.request.post("/api/ads", { data: { url: "bufferbrand.invalid", competitors: [] } });
  expect(added.ok()).toBe(true);
  await page.goto("/settings");
  await page.getByRole("tab", { name: /AI CMO/ }).click();
  await page.getByLabel("Buffer API key").fill("not-the-right-key");
  await page.getByRole("button", { name: "Check and save" }).click();
  await expect(page.getByText(/Buffer rejected the API key/)).toBeVisible();
  await page.getByLabel("Buffer API key").fill("buffer-test-key");
  await page.getByRole("button", { name: "Check and save" }).click();
  const company = page.getByRole("group", { name: /bufferbrand.invalid/ });
  await company.getByLabel("LinkedIn").selectOption("li1");
  await expect(page.getByText("Channel saved")).toBeVisible();
  if (SHOTS) await company.screenshot({ path: `${SHOTS}/buffer-channels.png` });
  await page.reload();
  await page.getByRole("tab", { name: /AI CMO/ }).click();
  await expect(company.getByLabel("LinkedIn")).toHaveValue("li1");
  await expect(page.getByLabel("Buffer API key")).toHaveValue("");
});

test("Canva connects from localhost and returns there, still logged in", async ({ page }) => {
  const home = "http://localhost:3100";
  await page.goto(`${home}/login`);
  await page.getByLabel("Email").fill(OWNER_EMAIL);
  await page.getByLabel("Password").fill("e2e-password");
  await page.getByRole("button", { name: /log in/i }).click();
  await expect(page).not.toHaveURL(/login/);
  await page.goto(`${home}/settings`);
  await page.getByRole("tab", { name: /AI CMO/ }).click();
  await expect(page.getByText("http://127.0.0.1:3100/api/canva/callback")).toBeVisible();
  await page.getByLabel("Canva client ID").fill("canva-test-app");
  await page.getByLabel("Canva client secret").fill("canva-test-secret");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/canva-settings.png`, fullPage: true });
  await page.getByRole("button", { name: "Save Canva app" }).click();
  await page.getByRole("button", { name: "Connect Canva" }).click();
  await expect(page.getByText("Connected as Test Owner")).toBeVisible();
  await expect(page).toHaveURL(`${home}/settings`);
  await expect(page.getByLabel("Canva client secret")).toHaveValue("");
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
  const paths = ["/", "/cmo", "/cmo?tab=ads", "/commander", "/agents", "/collaboration", "/content", "/video", "/images", "/seo", "/campaigns", "/calendar", "/resources", "/analytics", "/tasks", "/integrations", "/settings", "/profile"];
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

test("a new user signs up and only has two things to set up", async ({ page }) => {
  await page.goto("/signup");
  await page.getByLabel("Your name", { exact: true }).fill("Gia");
  await page.getByLabel("Email", { exact: true }).fill(`gia-${Date.now()}@e2e.test`);
  await page.getByRole("textbox", { name: /^Password/ }).fill("a long password");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/setup$/);
  await expect(page.getByRole("heading", { name: "Two things and you can start" })).toBeVisible({ timeout: 30000 });
  await expect(page.getByLabel(/^Your website/)).toBeVisible();
  await expect(page.getByLabel(/^Google Gemini key/)).toBeVisible();
  await page.getByRole("radio", { name: /Groq/ }).check();
  await expect(page.getByLabel(/^Groq key/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Get a free key" })).toHaveAttribute("href", "https://console.groq.com/keys");
  await expect(page.getByTestId("setup-count").first()).toHaveText("0/2");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/setup-new.png`, fullPage: true });
  if (SHOTS) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `${SHOTS}/setup-phone.png`, fullPage: true });
    await page.setViewportSize({ width: 1280, height: 720 });
  }
  // The new workspace has its own name in the menu, and no Plinkmind logo.
  await expect(page.locator("aside")).toContainText("Gia");
  await expect(page.locator('aside img[src="/brand/logo-white.svg"]')).toHaveCount(0);
  // Until the company and AI provider are added, the dashboard sends a new workspace here, unless skipped.
  await page.goto("/");
  await expect(page).toHaveURL(/\/setup$/);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  // Less-used pages wait under More tools.
  await expect(page.locator("aside").getByRole("link", { name: "Task Manager" })).toHaveCount(0);
  await page.locator("aside").getByRole("button", { name: "More tools" }).click();
  await expect(page.locator("aside").getByRole("link", { name: "Task Manager" })).toBeVisible();
  // Another AI is chosen in Settings. After that only the website is left to add.
  await page.goto("/setup");
  await page.getByRole("link", { name: "Use another AI" }).click();
  await expect(page.getByRole("heading", { name: "AI text provider" })).toBeVisible();
  await page.request.put("/api/settings", { data: { llm: { provider: "custom", model: "stub-model", baseUrl: "http://127.0.0.1:4010/v1", useTools: true, apiKey: "stub-key" } } });
  await page.goto("/setup");
  await expect(page.getByRole("heading", { name: "One thing and you can start" })).toBeVisible();
  await expect(page.getByRole("radio")).toHaveCount(0);
  await page.getByLabel(/^Your website/).fill("nothing-here.invalid");
  await page.getByRole("button", { name: "Start" }).click();
  // A website that cannot be read is said plainly, and corrected on the spot.
  await expect(page.getByRole("heading", { name: "Check your website address" })).toBeVisible({ timeout: 30000 });
  await expect(page.getByLabel(/^Your website/)).toHaveValue("nothing-here.invalid");
  await expect(page.getByTestId("setup-count")).toHaveCount(0);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "Check your website address" })).toBeVisible({ timeout: 30000 });
  await page.getByText("Add later").click();
  await expect(page.getByTestId("setup-images")).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/setup-website.png`, fullPage: true });
  // Once the website has been read, only the first goal is left. The answer is a stand-in: these tests stay offline.
  await page.route("**/api/ads", (r) => r.fulfill({ json: [{ id: "00000000-0000-4000-8000-000000000001", name: "Gia Bakes", url: "gia.example", status: "ready", brand: { oneLiner: "Fresh bread every morning." } }] }));
  await page.goto("/setup");
  await expect(page.getByRole("heading", { name: "You are ready" })).toBeVisible();
  await expect(page.getByText("Fresh bread every morning.")).toBeVisible();
  await page.getByRole("button", { name: "Plan our posts for the next 7 days" }).click();
  await expect(page.getByLabel(/^What should the team do first/)).toHaveValue("Plan our posts for the next 7 days");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/setup-ready.png`, fullPage: true });
});

test("a forgotten password is replaced with a code from an email", async ({ page }) => {
  const smtp = await startStubSmtp(4013);
  try {
    const email = `hana-${Date.now()}@e2e.test`;
    expect((await page.request.post("/api/auth/signup", { data: { name: "Hana", email, password: "the old password" } })).ok()).toBe(true);
    await page.context().clearCookies();
    await page.goto("/login");
    await page.getByRole("link", { name: "Forgot password?" }).click();
    await page.getByLabel("Email").fill(email);
    await page.getByRole("button", { name: "Send code" }).click();
    await expect(page.getByRole("status")).toContainText("a code is on its way");
    await expect.poll(() => smtp.mails.length).toBe(1);
    const code = /code is (\d{4} \d{4})/.exec(smtp.mails[0])![1];
    await page.getByLabel("Code from the email").fill(code === "0000 0000" ? "1111 1111" : "0000 0000");
    await page.getByLabel(/^New password/).fill("a brand new password");
    await page.getByRole("button", { name: "Set new password" }).click();
    await expect(page.getByLabel("Code from the email")).toHaveAttribute("aria-invalid", "true");
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/forgot-code.png` });
    await page.getByLabel("Code from the email").fill(code);
    await page.getByRole("button", { name: "Set new password" }).click();
    await expect(page.getByRole("heading", { name: "Password changed" })).toBeVisible();
    await page.getByRole("link", { name: "Back to log in" }).click();
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill("a brand new password");
    await page.getByRole("button", { name: "Log in" }).click();
    await expect(page).not.toHaveURL(/login/);
  } finally {
    await smtp.close();
  }
});

test("health checks are open and every answer carries the security headers", async ({ request }) => {
  const live = await request.get("/api/health");
  expect(await live.json()).toEqual({ status: "ok" });
  const ready = await request.get("/api/health/ready");
  expect(ready.status()).toBe(200);
  const page = await request.get("/login");
  expect(page.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(page.headers()["x-content-type-options"]).toBe("nosniff");
  const script = (await page.text()).match(/\/_next\/static\/[^"']+\.js/)![0];
  expect((await request.get(script)).headers()["cache-control"]).toContain("immutable");
  expect((await request.get("/brand/logo-white.svg")).headers()["cache-control"]).toContain("max-age=86400");
});

test("the light look is remembered and drawn from the start", async ({ page }) => {
  await login(page);
  await page.locator("aside").getByRole("button", { name: "Light look" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  for (const [name, url] of [["dashboard", "/"], ["cmo", "/cmo"], ["settings", "/settings"], ["calendar", "/calendar"]]) {
    await page.goto(url);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await expect(page.getByRole("heading").first()).toBeVisible();
    await expect(page.locator(".spinner")).toHaveCount(0);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/light-${name}.png`, fullPage: true });
  }
  await page.locator("aside").getByRole("button", { name: "Dark look" }).click();
  await page.reload();
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", "light");
});

test("a wrong limit is explained next to its field", async ({ page }) => {
  await login(page);
  await page.goto("/settings?tab=limits");
  const field = page.getByLabel("Maximum tasks per workflow");
  const before = await field.inputValue();
  await field.fill("999");
  await page.getByRole("button", { name: "Save limits" }).click();
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByText("Enter 30 or less.")).toBeVisible();
  await expect(alert(page)).toContainText("Check the marked fields");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/field-error.png`, fullPage: true });
  await field.fill(before);
  await page.getByRole("button", { name: "Save limits" }).click();
  await expect(page.getByText("Limits saved")).toBeVisible();
  await expect(field).not.toHaveAttribute("aria-invalid", "true");
});

test("a deleted brand comes back with Undo, and later from Recently deleted", async ({ page }) => {
  await login(page);
  const made = await page.request.post("/api/ads", { data: { url: "undo-me.invalid" } });
  expect(made.ok()).toBe(true);
  const id = (await made.json()).id as string;
  await page.goto(`/ads/${id}`);
  const name = await page.getByRole("heading", { level: 1 }).innerText();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page).toHaveURL(/\/cmo/);
  await expect(page.getByText(`${name} deleted.`)).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/undo.png` });
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page).toHaveURL(new RegExp(`/ads/${id}`));
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page).toHaveURL(/\/cmo/);
  await page.goto("/settings?tab=deleted");
  await page.getByRole("button", { name: "Restore" }).first().click();
  await expect(page.getByText(`${name} is back`)).toBeVisible();
  expect((await page.request.get(`/api/ads/${id}`)).status()).toBe(200);
  await page.request.delete(`/api/ads/${id}`);
});

test("one Freefield address and passcode serve both videos and pictures", async ({ page }) => {
  const stub = await startStubFreefield({ video: Buffer.alloc(0), image: Buffer.alloc(0) });
  try {
    await login(page);
    await page.goto("/settings?tab=media");
    const panel = (title: string) => page.locator("form", { has: page.getByRole("button", { name: title }) });
    const video = panel("Save").filter({ hasText: "Makes short AI clips" });
    await video.getByLabel("Provider").selectOption("freefield");
    await video.getByLabel("Passcode").fill(STUB_PASSCODE);
    await video.getByLabel("Service address (base URL)").fill(stub.url);
    await video.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Video provider saved")).toBeVisible();
    await expect(video.getByText("A key is saved and encrypted")).toBeVisible();
    const image = panel("Save image provider");
    await image.getByLabel("Provider").selectOption("freefield");
    await image.getByRole("button", { name: "Save image provider" }).click();
    await expect(page.getByText("Image provider saved")).toBeVisible();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/freefield-settings.png`, fullPage: true });
    expect(await (await page.request.get("/api/settings")).text()).not.toContain(STUB_PASSCODE);

    const test = await page.request.post("/api/integrations", { data: { id: "freefield" } });
    expect(await test.text()).toContain("z-image is ready for pictures. video-t2v is ready for videos.");
    await page.goto("/integrations");
    // Saving the form again keeps sharing the address, so a new one is entered only once.
    const seen = await (await page.request.get("/api/settings")).json();
    expect(seen.image.effective).toMatchObject({ model: "z-image", baseUrl: "", problem: null });
    // The answer is shown under the line that was tested.
    const line = page.locator("li", { hasText: "Freefield studio" });
    await line.getByRole("button", { name: "Test connection" }).click();
    await expect(line.getByText(/^Connected\. z-image is ready/)).toBeVisible();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/freefield-tested.png` });
    await stub.close();
    await line.getByRole("button", { name: "Test connection" }).click();
    await expect(line.getByText(/^Could not reach Freefield/)).toBeVisible();
    expect(stub.state.posts).toEqual([]);
    // Leave the app as the other checks expect it.
    const off = { provider: "", model: "", baseUrl: "", clearKey: true };
    await page.request.put("/api/settings", { data: { image: off, video: { ...off, extraInput: "" } } });
  } finally {
    await stub.close().catch(() => {});
  }
});

test("the owner gives an own marketing strategy, typed or from a file", async ({ page }) => {
  await login(page);
  await page.goto("/cmo?open=strategy");
  const box = page.getByLabel("Strategy for Plinkmind");
  await box.fill("Sell to safety managers first.");
  // Closing the section does not lose what was typed.
  await page.getByText("Your own marketing strategy").click();
  await page.getByText("Your own marketing strategy").click();
  await expect(box).toHaveValue("Sell to safety managers first.");
  await page.getByRole("button", { name: "Save strategy" }).click();
  await expect(page.getByText("the team follows it for Plinkmind")).toBeVisible();
  page.on("dialog", (d) => void d.accept());
  await page.getByLabel("Read the strategy from a PDF, Word or text file").setInputFiles({ name: "plan.txt", mimeType: "text/plain", buffer: Buffer.from("A plan from a file.") });
  await expect(box).toHaveValue("A plan from a file.");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/strategy.png` });
  const stored = page.waitForResponse((r) => r.url().endsWith("/api/strategy") && r.request().method() === "PUT");
  await page.getByRole("button", { name: "Save strategy" }).click();
  expect((await stored).ok()).toBe(true);
  await page.goto("/cmo");
  await page.getByText("Your own marketing strategy").click();
  await expect(box).toHaveValue("A plan from a file.");
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByText("· optional")).toBeVisible();
});

test("the owner changes the password on the Profile page, and it still works at the next login", async ({ page }) => {
  await login(page);
  const change = async (from: string, to: string, again = to) => {
    await page.getByLabel("Current password").fill(from);
    await page.getByLabel("New password", { exact: false }).first().fill(to);
    await page.getByLabel("New password again").fill(again);
    await page.getByRole("button", { name: "Change password" }).click();
  };
  const enter = async (password: string) => {
    await page.locator("aside").getByRole("button", { name: "Log out" }).click();
    await page.getByLabel("Email").fill(OWNER_EMAIL);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Log in" }).click();
  };
  await page.locator("aside").getByTestId("account").click();
  await expect(page.getByRole("heading", { name: "Profile", exact: true })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/profile.png`, fullPage: true });
  await change("e2e-password", "a new e2e password", "something else!");
  await expect(page.getByText("The two new passwords are not the same.")).toBeVisible();
  await change("wrong password", "a new e2e password");
  await expect(page.getByText("That password is incorrect.")).toBeVisible();
  await change("e2e-password", "a new e2e password");
  await expect(page.getByText("Password changed.")).toBeVisible();
  await enter("a new e2e password");
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  // Back to the password the other checks use.
  await page.goto("/profile");
  await change("a new e2e password", "e2e-password");
  await expect(page.getByText("Password changed.")).toBeVisible();
  await enter("e2e-password");
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
});

test("two-step login: turned on with an app, asked at login, and turned off", async ({ page }) => {
  await login(page);
  await page.goto("/profile");
  await page.getByLabel("Your password").fill("e2e-password");
  await page.getByRole("button", { name: "Set up two-step login" }).click();
  const secret = await page.getByTestId("totp-key").innerText();
  await expect(page.getByAltText("Picture to scan")).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/two-step.png`, fullPage: true });
  const now = Math.floor(Date.now() / 1000);
  await page.getByLabel("6-digit code from the app").fill(await generate({ secret, epoch: now }));
  await page.getByRole("button", { name: "Turn on", exact: true }).click();
  await expect(page.getByTestId("recovery-codes").locator("li")).toHaveCount(10);
  const codes = await page.getByTestId("recovery-codes").locator("li").allInnerTexts();
  expect(codes).toHaveLength(10);
  // This browser stays logged in.
  await page.goto("/profile");
  await expect(page.getByText("10 recovery codes are left")).toBeVisible();
  await page.locator("aside").getByRole("button", { name: "Log out" }).click();
  await page.getByLabel("Email").fill(OWNER_EMAIL);
  await page.getByLabel("Password").fill("e2e-password");
  await page.getByRole("button", { name: "Log in" }).click();
  const code = page.getByLabel("Code from your authenticator app");
  await code.fill("000000");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/two-step-login.png` });
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(code).toHaveAttribute("aria-invalid", "true");
  await code.fill(await generate({ secret, epoch: now + 30 }));
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  await page.goto("/profile");
  await page.getByText("Turn it off", { exact: true }).click();
  await page.getByLabel("Your password").fill("e2e-password");
  await page.getByLabel("Code from your app, or a recovery code").fill(codes[0]);
  await page.getByRole("button", { name: "Turn off two-step login" }).click();
  await expect(page.getByRole("button", { name: "Set up two-step login" })).toBeVisible();
});
