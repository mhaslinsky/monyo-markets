import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { emptyState } from "@monyo-markets/contract";
import type { Market, State } from "@monyo-markets/contract";
import { SESSION_COOKIE } from "@monyo-markets/site-server";
import type { signedCookies } from "@monyo-markets/site-server";
import { authOrigin, authTime } from "./slack-auth.ts";

const path = "/leaderboard";
const player = (balance: number, bankruptcyCount = 0) =>
  ({ balance, bankruptcyCount, allowancePeriodStart: 0, bankruptcyMonth: null });
const market: Market = {
  id: "fixture", question: "Fixture odds?", creatorId: "U123", excludedIds: [], criteria: "Criteria",
  jobDeclaration: "not-about-a-job", createdAt: "2026-11-30T12:00:00.000Z", closeAt: "2026-12-05T12:00:00.000Z",
  earlyClosed: false, settlement: null, liquidity: 100, outstanding: { YES: 100, NO: 100 },
  positions: { U123: { shares: { YES: 100, NO: 100 }, netCredits: 0 } },
};

export async function checkLeaderboard({
  context, home, statePath, site, requestRaw, memberCookie, nonmemberCookie, signer,
  checkHtml, restoreDirectory,
}: {
  context: TestContext;
  home: string; statePath: string; site: string; memberCookie: string; nonmemberCookie: string;
  requestRaw: (url: string, headers: Record<string, string>, method?: string) => Promise<Response>;
  signer: ReturnType<typeof signedCookies>; checkHtml: (body: string, response: Response) => void; restoreDirectory: () => void;
}) {
  const directoryPath = join(home, "directory.json");
  const save = (state: Partial<State> = {}) => writeFileSync(statePath, JSON.stringify({ ...emptyState(), ...state }));
  const load = async (state?: Partial<State>) => {
    save(state);
    const response = await requestRaw(path, { cookie: memberCookie });
    assert.equal(response.status, 200);
    return response.text();
  };
  await context.test("leaderboard sets status from the original target before streaming", async () => {
    rmSync(statePath);
    const cold = await requestRaw(path, { cookie: memberCookie });
    assert.deepEqual([cold.status, await cold.text()], [500, ""]);
    save();
    const vectors: [string, string, string, number, string?][] = [
      [path, "GET", memberCookie, 200], [path, "GET", "", 200, "text/html"],
      [path, "GET", "", 401], [path, "POST", "", 401],
      [path, "GET", nonmemberCookie, 403], [path, "POST", nonmemberCookie, 403],
      ...["POST", "HEAD", "OPTIONS", "DELETE", "PUT", "PATCH", "TRACE", "PROPFIND"].map(
        (method): [string, string, string, number] => [path, method, memberCookie, 405]),
      [path + "/", "GET", memberCookie, 404], [path + "//", "POST", memberCookie, 404],
      ["/%6ceaderboard", "GET", memberCookie, 404], ["/LEADERBOARD", "GET", memberCookie, 404],
      ["/ignored/%2e%2e/leaderboard", "GET", memberCookie, 200],
      ["/markets/%2e%2e/leaderboard", "GET", memberCookie, 404],
      ["/markets/%2E%2E/leaderboard", "GET", memberCookie, 404],
      ["/markets/x/%2e%2e/../leaderboard", "GET", memberCookie, 404],
      [path + "?q=%FF", "GET", memberCookie, 400], [authOrigin + path, "GET", memberCookie, 400],
    ];
    for (const [url, method, cookie, expected, accept = "*/*"] of vectors) {
      const response = await requestRaw(url, { cookie, accept }, method);
      const body = await response.text();
      assert.deepEqual([response.status, response.headers.get("allow")],
        [expected, expected === 405 ? "GET" : null], `${method} ${url} ${expected}`);
      if (expected === 200) assert.match(body, cookie ? /No players yet/ : /Sign in with Slack/);
      else if (expected === 403) assert.match(body, /You need to be in #monyo-markets/);
      else if (expected === 404 && url.startsWith("/markets/")) assert.match(body, /Market not found/);
      else assert.equal(body, "");
    }
    rmSync(statePath);
    const warm = await requestRaw(path, { cookie: memberCookie });
    assert.equal(warm.status, 200);
    assert.match(await warm.text(), /No players yet/);
    save();
    rmSync(directoryPath);
    const unavailable = await requestRaw(path, { cookie: memberCookie });
    assert.equal(unavailable.status, 503);
    assert.match(await unavailable.text(), /check channel membership/);
    restoreDirectory();
  });

  await context.test("served leaderboard shows standings, Bankruptcy Court and reduced motion", async () => {
    writeFileSync(directoryPath, JSON.stringify({ version: 1, channel: "C123", updatedAt: new Date(authTime).toISOString(),
      memberIds: ["U123", "U789"], profiles: { U123: { name: "<A & B>" } } }));
    const markets = { fixture: market };
    const equipped = { ...player(45), owned: ["title-sharp"], equipped: { title: "title-sharp" } };
    const withTitle = await load({ markets, featureFlags: { cosmetics: "everyone" }, players: { U123: equipped } });
    assert.match(withTitle, /class="pod-name [^"]*">[^]*?class="player-title">Sharp<\/span><span class="pod-eq/);
    const ranked = await load({ markets, players: { U105: player(60), U103: player(100), U104: player(70), U789: player(98), U123: player(45) } });
    assert.deepEqual([...ranked.matchAll(/class="(?:pod|lrow)-name [^"]*"><a class="[^"]*" href="\/players\/(\w+)"/g)].map(([, id]) => id),
      ["U123", "U103", "U789", "U104", "U105"]);
    assert.match(ranked, /class="pod-eq [^"]*">145/);
    const court = await load({ markets, players: { U123: player(45), U102: player(50, 2), U103: player(49, 1) } });
    assert.match(court, /<b class="[^"]*">3<\/b> resets/);
    assert.match(court, /href="\/players\/U103"><span class="av [^"]*" aria-hidden="true">UP<\/span><span>Unknown player<\/span><\/a>/);
    assert.deepEqual([...court.matchAll(/href="\/players\/(\w+)">[^<]+<\/a><\/b> <span class="pill lb-bust-flag [^"]*">Under 50</g)]
      .map(([, userId]) => userId), ["U103"]);
    assert.equal([...court.matchAll(/class="pill lb-bust-flag bg-no-tint text-no"><svg/g)].length, 1);
    assert.match(court, /×2<em class="[^"]*">Repeat offender<\/em>/);
    assert.deepEqual([...court.matchAll(/<progress class="lb-reset-bar [^"]*" aria-hidden="true" max="2" value="([12])"/g)].map(([, value]) => value), ["2", "1"]);
    assert.match(court, /id="court-h"[^>]*><svg(?=[^>]* aria-hidden="true")(?=[^>]* focusable="false")[^>]*>/);
    const overflow = await load({ markets, players: { U123: player(Number.MAX_SAFE_INTEGER), U102: player(100) } });
    assert.match(overflow, /1 player couldn&#x27;t be ranked/);
    assert.match(overflow, /class="pod-name [^"]*"><a class="[^"]*" href="\/players\/U102">Unknown player</);
    assert.match(await load(), /No players yet[\s\S]*<b class="[^"]*">0<\/b> resets/);
    const ties = await load({ players: { U102: player(300), U101: player(300), U100: player(100), U123: player(100), U789: player(100) } });
    assert.match(ties, /class="pod pod-1 (?:(?!<\/div>)[\s\S])*class="pod-name [^"]*"><a class="[^"]*" href="\/players\/U101">Unknown player<(?:(?!<\/div>)[\s\S])*class="pod-sub [^"]*">Tied/);
    assert.deepEqual(ties.match(/class="lrow-eq [^"]*">100<\/b><small class="[^"]*">Tied/g)?.length, 2);
    assert.deepEqual((await load({ players: { U102: player(300), U123: player(200), U103: player(100) } }))
      .match(/class="pod pod-[123] [^"]*\bis-me animate-row-glow\b/g)?.map(match => match.slice(11, 16)), ["pod-2"]);
    const css = await (await requestRaw("/plain.css", {})).text();
    assert.doesNotMatch(css, /lb-|p-leaderboard/);
    const sheet = /<link rel="stylesheet" href="(\/_next\/static\/[^"]+\.css)"/.exec(ties)?.[1];
    assert.ok(sheet, "Missing Tailwind stylesheet");
    const compiled = await (await requestRaw(sheet, {})).text();
    for (const [utility, selector] of [["animate-crown-bob", ".animate-crown-bob"], ["animate-row-glow", ".animate-row-glow"],
      ["animate-gavel-strike", ".animate-gavel-strike"], ["before:animate-step-rise", ".before\\:animate-step-rise:before"],
      ["after:animate-court-shake", ".after\\:animate-court-shake:after"]]) {
      assert.ok(ties.includes(utility), utility);
      const escaped = selector.replace(/[\\.:()]/g, "\\$&");
      assert.match(compiled, new RegExp(`${escaped}\\{[^}]*animation:[^};]*\\blb-`), utility);
      assert.match(compiled, new RegExp(`@media \\(prefers-reduced-motion:reduce\\)\\{${escaped}\\{animation:none\\}`), utility);
    }
  });

  await context.test("leaderboard shares one snapshot and isolates cash in HTML, RSC and both prefetch segments", async () => {
    const reads = join(home, "state-reads");
    const secondCookie = signer.sign(SESSION_COOKIE, { userId: "U789" }, 43_200).split(";")[0];
    save({ themeOverride: "christmas", markets: { fixture: { ...market, positions: {
      U123: market.positions.U123, U789: market.positions.U123,
    } } }, players: { U101: player(500_000), U102: player(400_000), U103: player(300_000), U123: player(153_579, 2), U789: player(246_802, 1) } });
    const shell = readFileSync(join(site, ".next/server/app/leaderboard.html"), "utf8");
    const pageKey = "/!" + Buffer.from("(site)").toString("base64url") + "/leaderboard/__PAGE__";
    const pageSegment = readFileSync(join(site, `.next/server/app/leaderboard.segments${pageKey}.segment.rsc`), "utf8");
    for (const segment of [undefined, "", "/_tree", pageKey]) for (const [index, cookie] of [memberCookie, secondCookie, ""].entries()) {
      const fields: Record<string, string> = { cookie, accept: "text/html" };
      if (segment !== undefined) fields.RSC = "1";
      if (segment) Object.assign(fields, { "Next-Router-Prefetch": "1", "Next-Router-Segment-Prefetch": segment });
      writeFileSync(reads, "");
      let response = await requestRaw(path, fields);
      if (response.status === 307) {
        assert.equal(readFileSync(reads, "utf8"), "open\n", "RSC redirect");
        writeFileSync(reads, "");
        response = await requestRaw(response.headers.get("location") ?? "", fields);
      }
      const body = await response.text();
      const live = Boolean(cookie && !segment);
      assert.equal(response.status, cookie || segment === undefined ? 200 : 401);
      assert.equal(response.headers.get("cache-control"), "private, no-store");
      assert.equal(readFileSync(reads, "utf8"), cookie ? "open\n" : "", `segment=${segment}`);
      const own = index === 0 ? "153,579" : "246,802";
      assert.ok(!body.includes(index === 0 ? "246,802" : "153,579"));
      assert.equal(body.includes(own), live);
      if (segment === pageKey && cookie) assert.equal(body, pageSegment);
      if (!cookie || segment !== undefined) continue;
      assert.equal(body.slice(0, shell.length), shell);
      assert.doesNotMatch(body, /\/auth\/logout/);
      assert.match(body, /data-theme="christmas"><div class="theme-fx theme-fx-christmas"[^>]*><span class="snow-layer"><\/span><\/div><header class="/);
      assert.deepEqual([...body.matchAll(/class="lrow-bal [^"]*">[^]*?<\/svg>([\d,]+)/g)].map(([, cash]) => cash), [own]);
      assert.equal((body.slice(shell.length).match(/class="[^"]*" aria-current="page" href="\/leaderboard"/g) ?? []).length, 2);
      checkHtml(body, response);
    }
    const simultaneous = await Promise.all([memberCookie, secondCookie].map(async cookie =>
      (await requestRaw(path, { cookie })).text()));
    assert.deepEqual(simultaneous.map(body => [...body.matchAll(/class="lrow-bal [^"]*">[^]*?<\/svg>([\d,]+)/g)].map(([, cash]) => cash)),
      [["153,579"], ["246,802"]]);
    rmSync(reads);
    restoreDirectory();
    save();
    context.diagnostic("Both members matched the prerendered shell. Each authenticated request opened state.json once. Signed-out requests never opened it.");
  });
}
