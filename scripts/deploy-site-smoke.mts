import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { request } from "node:http";
import type { IncomingHttpHeaders } from "node:http";

type Page = { status: number; headers: IncomingHttpHeaders; text: string };
class SmokeFailure extends Error {}
const origin = process.env.SITE_ORIGIN?.trim() ?? "";
const count = (text: string, pattern: RegExp) => (text.match(pattern) ?? []).length;
const themed = (text: string) => /data-theme="[a-z]+"/.test(text);
const css = (text: string) => count(text, /href="\/_next\/static\/[^"]+\.css"/g);
const inlineScripts = (text: string) => count(text, /<script(?![^>]*\bsrc=)[^>]*>/g);
const styleAttrs = (text: string) => count(text, / style="/g);

export function hasOddsChart(markup: string) {
  return /<h2\b[^>]*>Odds history<\/h2>/.test(markup);
}

export function isChatAnswer(reply: unknown, fallback: string) {
  return typeof reply === "string" && reply.trim().length > 0 && reply.trim() !== fallback;
}

function verify(condition: unknown, check: string) {
  if (!condition) throw new SmokeFailure(check);
}

function call(path: string, headers: Record<string, string>, body?: string) {
  const host = new URL(origin).host;
  return new Promise<Page>((resolve, reject) => {
    const req = request({
      host: "127.0.0.1", port: Number(process.env.PORT), path,
      method: body === undefined ? "GET" : "POST",
      headers: { host, ...headers, ...(body === undefined ? {} : { "content-length": String(Buffer.byteLength(body)) }) },
    }, response => {
      const chunks: Buffer[] = [];
      response.on("data", chunk => chunks.push(chunk));
      response.on("error", reject);
      response.on("end", () => resolve({
        status: response.statusCode ?? 0, headers: response.headers, text: Buffer.concat(chunks).toString("utf8"),
      }));
    });
    req.setTimeout(90_000, () => req.destroy(new Error("Request timed out.")));
    req.on("error", reject);
    req.end(body);
  });
}

const navigation = { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document", accept: "text/html" };

function session() {
  const secret = process.env.SESSION_SECRET?.trim();
  const directory = JSON.parse(readFileSync("/data/directory.json", "utf8"));
  const userId: unknown = directory.memberIds?.[0];
  verify(secret && typeof userId === "string" && userId.length, "No directory member or session configuration.");
  const payload = Buffer.from(JSON.stringify({ userId, issuedAt: Date.now() })).toString("base64url");
  const purpose = "__Host-monyo-session";
  const mac = createHmac("sha256", secret!).update(purpose).update(":").update(payload).digest("base64url");
  return `${purpose}=${payload}.${mac}`;
}

function checkDocument(page: Page, label: string) {
  verify(page.status === 200 && page.text.length && !inlineScripts(page.text) && !styleAttrs(page.text), label);
}

async function checkBalance(cookie: string) {
  const path = "/probe/balance";
  const first = await call(path, { ...navigation, cookie });
  const csrf = /name="csrf" value="([^"]+)"/.exec(first.text)?.[1];
  console.log(`GET /probe/balance ${first.status} form=${csrf ? "yes" : "no"}`);
  if (first.status !== 200 || !csrf) throw new SmokeFailure("Balance form");
  const post = await call(path, {
    cookie, origin, "sec-fetch-site": "same-origin", "content-type": "application/x-www-form-urlencoded",
  }, new URLSearchParams({ csrf }).toString());
  const location = post.headers.location === origin + path;
  const flash = post.headers["set-cookie"]?.[0]?.split(";")[0];
  console.log(`POST /probe/balance ${post.status} location=${location ? "site" : "OTHER"} flash=${flash ? "yes" : "no"}`);
  if (post.status !== 303 || !location || !flash) throw new SmokeFailure("Balance redirect");
  const shown = await call(path, { ...navigation, cookie: `${cookie}; ${flash}` });
  const receipt = /Balance: -?\d+/.test(shown.text) ? "balance" : /No player yet/.test(shown.text) ? "No player yet" : "none";
  const cleared = /Max-Age=0/.test(String(shown.headers["set-cookie"] ?? ""));
  console.log(`GET after 303 ${shown.status} receipt=${receipt} cleared=${cleared}`);
  verify(shown.status === 200 && receipt !== "none" && cleared, "Balance receipt");
}

async function checkChat(lobby: Page, cookie: string, dev: boolean, fallback: string) {
  const urlSet = Boolean(process.env.MODEL_HELPER_URL);
  const tokenSet = Boolean(process.env.MODEL_HELPER_TOKEN);
  console.log(`helper url set=${urlSet} token set=${tokenSet}`);
  const path = "/bonyo/chat";
  const button = /aria-label="Ask Bonyo"/.test(lobby.text);
  console.log(`lobby ${lobby.status} askBonyoButton=${button}`);
  const headers = { origin, "content-type": "application/json" };
  const anon = await call(path, headers, "{}");
  console.log(`chat without session ${anon.status}`);
  verify(anon.status === 401, "Anonymous chat refusal");
  if (dev && !urlSet && !tokenSet) {
    verify(!button, "Disabled chat button");
    return;
  }
  verify(urlSet && tokenSet && button, "Chat configuration");
  const body = JSON.stringify({ message: "How do I sell a share?", history: [] });
  for (const attempt of ["chat", "chat retry"]) {
    const started = Date.now();
    const reply = await call(path, { ...headers, cookie, "sec-fetch-site": "same-origin" }, body);
    const type = reply.headers["content-type"];
    const response = type?.includes("application/json") ? JSON.parse(reply.text) : null;
    const answered = isChatAnswer(response?.reply, fallback);
    console.log(`${attempt} ${reply.status} in ${Date.now() - started} ms nap=${Boolean(response?.nap)} reply=${answered ? "present" : "missing"}`);
    if (reply.status === 200 && !response?.nap && answered) return;
  }
  throw new SmokeFailure("CHAT CHECK FAILED");
}

async function main(dev: boolean, chatFallback: string) {
  const cookie = session();
  const member = { ...navigation, cookie };
  console.log("--- lobby");
  const lobby = await call("/", member);
  const html = lobby.text;
  const cards = count(html, /class="mkt[ "]/g);
  console.log(`GET / ${lobby.status} bytes=${html.length} cards=${cards} themed=${themed(html)} badges=${count(html, /class="(nav|tab)-badge"/g)} tailwindCss=${css(html)} siteCss=${count(html, /href="\/site\.css"/g)} inlineScripts=${inlineScripts(html)} styleAttrs=${styleAttrs(html)}`);
  checkDocument(lobby, "Signed-in lobby");
  verify(html.includes('id="lobby-heading"'), "Lobby heading");
  verify(css(html) > 0, "Lobby stylesheet");

  console.log("--- market");
  const ids = [...new Set([...html.matchAll(/href="\/markets\/([0-9a-f-]{36})"/g)].map(match => match[1]))];
  if (!ids.length) {
    const snapshot = JSON.parse(readFileSync("/data/state.json", "utf8"));
    ids.push(...Object.keys(snapshot.markets ?? {}).filter(id => /^[0-9a-f-]{36}$/.test(id)).slice(0, 1));
  }
  verify(ids.length, "No market available for the signed-in smoke.");
  for (const [index, id] of ids.slice(0, 3).entries()) {
    const market = await call(`/markets/${id}`, member);
    const body = market.text;
    const chart = hasOddsChart(body);
    console.log(`GET /markets/<id ${index + 1}> ${market.status} bytes=${body.length} chart=${chart} themed=${themed(body)} inlineScripts=${inlineScripts(body)} styleAttrs=${styleAttrs(body)}`);
    checkDocument(market, "Signed-in market");
    verify(chart, "Market chart");
  }
  const missing = await call("/markets/00000000-0000-4000-8000-000000000000", member);
  console.log(`GET /markets/<unknown> ${missing.status}; links found ${ids.length}`);
  verify(missing.status === 404, "Missing market");

  console.log("--- leaderboard");
  const board = await call("/leaderboard", member);
  const boardHtml = board.text;
  console.log(`GET /leaderboard ${board.status} bytes=${boardHtml.length} rows=${count(boardHtml, /class="lrow[ "]/g)} podium=${/aria-label="Top players"/.test(boardHtml)} court=${/[Cc]ourt/.test(boardHtml)} themed=${themed(boardHtml)} inlineScripts=${inlineScripts(boardHtml)} styleAttrs=${styleAttrs(boardHtml)}`);
  checkDocument(board, "Leaderboard");

  console.log("--- results");
  const results = await call("/results", member);
  const resultsNav = /aria-current="page"[^>]*>[^<]*Results|Results[^<]*<\/a>/.test(results.text);
  console.log(`GET /results ${results.status} bytes=${results.text.length} themed=${themed(results.text)} inlineScripts=${inlineScripts(results.text)} styleAttrs=${styleAttrs(results.text)} resultsNav=${resultsNav}`);
  checkDocument(results, "Results");

  console.log("--- profile");
  const me = await call("/me", member);
  console.log(`GET /me ${me.status} bytes=${me.text.length} themed=${themed(me.text)} inlineScripts=${inlineScripts(me.text)} styleAttrs=${styleAttrs(me.text)}`);
  checkDocument(me, "Profile");
  const players = [...new Set([...boardHtml.matchAll(/href="\/players\/([A-Z0-9]+)"/g)].map(match => match[1]))];
  for (const [index, id] of players.slice(0, 2).entries()) {
    const page = await call(`/players/${id}`, member);
    console.log(`GET /players/<player ${index + 1}> ${page.status} bytes=${page.text.length} inlineScripts=${inlineScripts(page.text)} styleAttrs=${styleAttrs(page.text)}`);
    checkDocument(page, "Player page");
  }
  for (const path of ["/markets/%2e%2e/leaderboard", "/markets/%2e%2e/results", "/ME", "/%6de",
    "/players/UNOSUCHPLAYER", "/markets/%2e%2e/me"]) {
    const page = await call(path, member);
    console.log(`GET ${path} ${page.status}`);
    verify(page.status === 404, "Noncanonical or missing page");
  }
  console.log(`player links found ${players.length}`);

  console.log("--- probe");
  await checkBalance(cookie);
  console.log("--- sign-out placement");
  const logouts = (text: string) => count(text, /action="\/auth\/logout"/g);
  console.log(`lobby logout=${logouts(html)} leaderboard logout=${logouts(boardHtml)} me logout=${logouts(me.text)} closingNext=${/>Closing next</.test(html)} lastCall=${/>Last call</.test(html)}`);
  verify(!logouts(html) && !logouts(boardHtml) && logouts(me.text) === 1, "Sign-out placement");
  console.log("--- bonyo chat");
  await checkChat(lobby, cookie, dev, chatFallback);

  const marketPath = `/markets/${ids[0]}`;
  const signIn = await call(marketPath, navigation);
  const link = /href="(\/auth\/start[^"]*)"/.exec(signIn.text)?.[1];
  console.log(`signed-out market ${signIn.status} sign-in link=${link ? "present" : "missing"}`);
  verify(signIn.status === 200 && link === `/auth/start?next=${encodeURIComponent(marketPath)}`, "Sign-in return link");
  const start = await call(link!, navigation);
  const slack = String(start.headers.location ?? "").startsWith("https://slack.com/");
  const stateCookie = String(start.headers["set-cookie"] ?? "").includes("monyo-state");
  console.log(`start ${start.status} to slack=${slack} state cookie=${stateCookie}`);
  verify(start.status === 302 && slack && stateCookie, "Sign-in start");
}

if (import.meta.main) {
  try {
    const [mode, fallback] = process.argv.slice(2);
    verify((mode === "dev" || mode === "live") && fallback, "Missing site smoke inputs.");
    await main(mode === "dev", fallback);
    console.log("final smoke exit=0");
  } catch (error) {
    console.log(`DEPLOY CHECK FAILED: ${error instanceof SmokeFailure ? error.message : "Site smoke could not complete"}`);
    console.log("final smoke exit=1");
    process.exitCode = 1;
  }
}
