// TEST ONLY. Imitates Tavily search, OpenStreetMap (Nominatim and Overpass), a few business websites
// and an SMTP mail server, so the growth team's real network paths are exercised without the internet.
import { createServer } from "node:http";
import { SMTPServer } from "smtp-server";

export const TAVILY_KEY = "tvly-test";

export async function startStubGrowth() {
  const requests = [];
  const state = { tavilyFail: 0, overpassBusy: false };
  let base = "";
  const send = (res, status, body, type = "application/json") => {
    res.writeHead(status, { "content-type": type });
    res.end(type === "application/json" ? JSON.stringify(body) : body);
  };
  const read = (req) => new Promise((resolve) => { let raw = ""; req.on("data", (c) => (raw += c)); req.on("end", () => resolve(raw)); });

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://stub");
    const raw = req.method === "POST" ? await read(req) : "";
    let body = null;
    try { body = raw && (req.headers["content-type"] ?? "").includes("json") ? JSON.parse(raw) : raw ? Object.fromEntries(new URLSearchParams(raw)) : null; } catch { body = raw; }
    requests.push({ method: req.method, path: url.pathname, query: url.search, headers: req.headers, body });

    if (url.pathname === "/tavily/search") {
      if (req.headers.authorization !== `Bearer ${TAVILY_KEY}`) return send(res, 401, { detail: "bad key" });
      if (state.tavilyFail > 0) { state.tavilyFail--; return send(res, 432, { detail: "Plan limit" }); }
      const q = String(body.query);
      if (body.include_domains?.length) {
        return send(res, 200, { results: [
          { title: "Need help", url: "https://www.threads.net/@riya/post/AAA111", content: "Looking for an AR developer to build a 3D product viewer for our furniture store in Pune. Budget ready, please DM quotes." },
          { title: "Hiring", url: "https://x.com/someone/status/222", content: "I am a freelance 3D artist available for hire." },
        ] });
      }
      if (/founder/i.test(q)) {
        return send(res, 200, { results: [
          { title: "Meet the founders of SkillNest", url: "https://news.example/skillnest", content: "Arjun Mehta, founder of SkillNest (skillnest.example), builds AI tutoring for engineering colleges." },
        ] });
      }
      return send(res, 200, { results: [{ title: "BrandX creator program", url: "https://brandx.example/creators", content: "BrandX runs a creator review program for XR headsets." }] });
    }

    if (url.pathname === "/nominatim/search") {
      if (/nowhere/i.test(url.searchParams.get("q") ?? "")) return send(res, 200, []);
      return send(res, 200, [{ osm_type: "node", osm_id: 1 }, { osm_type: "relation", osm_id: 1950254, display_name: "Raipur, Chhattisgarh, India" }]);
    }
    if (url.pathname === "/overpass") {
      if (state.overpassBusy) return send(res, 429, {});
      const q = body.data;
      if (!/area\(3601950254\)/.test(q)) return send(res, 400, { error: "wrong area" });
      if (/estate_agent/.test(q)) {
        return send(res, 200, { elements: [
          { type: "node", id: 11, tags: { name: "Sharma Realty", website: `${base}/site/sharma`, "addr:street": "GE Road", "addr:city": "Raipur" } },
          { type: "node", id: 12, tags: { name: "Verma Builders", phone: "+91 98260 00000", "addr:street": "VIP Road" } },
          { type: "way", id: 13, tags: { name: "Nameless Office Co" } },
          { type: "node", id: 14, tags: { "addr:street": "No name here" } },
        ] });
      }
      return send(res, 200, { elements: [] });
    }

    // Business websites. Sharma's site is plain http, has no phone layout and keeps its email on the contact page.
    if (url.pathname === "/site/sharma") return send(res, 200, `<html><head><title>Sharma Realty Raipur</title></head><body><h1>Flats in Raipur</h1><a href="/site/sharma/contact-us">Contact</a></body></html>`, "text/html");
    if (url.pathname === "/site/sharma/contact-us") return send(res, 200, `<html><body>Write to <a href="mailto:info@sharmarealty.example">info@sharmarealty.example</a> or logo@2x.png</body></html>`, "text/html");
    if (url.pathname === "/site/skillnest") return send(res, 200, `<html><head><title>SkillNest AI tutor</title><meta name="viewport" content="width=device-width"><meta name="description" content="AI tutoring"></head><body>Contact: hello@skillnest.example <a href="https://wa.me/919999">WhatsApp</a> <a href="https://instagram.com/skillnest">IG</a></body></html>`, "text/html");
    send(res, 404, { error: "not found" });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;

  // A mail server that accepts everything and keeps each message, so tests can read exactly what was sent.
  const mails = [];
  const smtp = new SMTPServer({
    secure: false,
    authOptional: false,
    allowInsecureAuth: true,
    disabledCommands: ["STARTTLS"],
    onAuth(auth, _session, cb) {
      if (auth.username === "owner@plinkmind.example" && auth.password === "app-password") return cb(null, { user: auth.username });
      return cb(Object.assign(new Error("Invalid login"), { responseCode: 535 }));
    },
    onData(stream, session, cb) {
      let raw = "";
      stream.on("data", (c) => (raw += c.toString()));
      stream.on("end", () => {
        mails.push({ from: session.envelope.mailFrom?.address, to: session.envelope.rcptTo.map((r) => r.address), raw });
        cb();
      });
    },
  });
  await new Promise((r) => smtp.listen(0, "127.0.0.1", r));
  const smtpPort = smtp.server.address().port;

  return {
    url: base,
    smtpPort,
    requests,
    mails,
    state,
    close: async () => {
      await new Promise((r) => server.close(r));
      await new Promise((r) => smtp.close(r));
    },
  };
}
