import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { emptyState } from "@monyo-markets/contract";
import type { Market, State } from "@monyo-markets/contract";
import { SESSION_COOKIE } from "@monyo-markets/site-server";
import type { signedCookies } from "@monyo-markets/site-server";
import { LEADERBOARD_MOTION_STYLES } from "../../src/site-leaderboard-motion-style.ts";
import { createSiteHandler } from "../../src/site.ts";
import type { siteConfig } from "../../src/site.ts";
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
  context, legacy, config, home, statePath, site, requestRaw, memberCookie, nonmemberCookie, signer,
  checkHtml, restoreDirectory,
}: {
  context: TestContext; legacy: ReturnType<typeof createSiteHandler>; config: ReturnType<typeof siteConfig>;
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
  await context.test("leaderboard decides legacy statuses from the original target before streaming", async () => {
    rmSync(statePath);
    assert.throws(() => createSiteHandler(config), { code: "ENOENT" });
    const cold = await requestRaw(path, { cookie: memberCookie });
    assert.equal(cold.status, 500);
    assert.equal(await cold.text(), "");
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
      const fields = { host: config.host, cookie, accept };
      const old = await legacy({ url, method, headers: fields });
      const response = await requestRaw(url, fields, method);
      const body = await response.text();
      assert.deepEqual([old.status, response.status, response.headers.get("allow")],
        [expected, expected, old.headers.Allow ?? null], `${method} ${url} ${expected}`);
      if (expected !== 200 || !cookie) assert.equal(body, old.body, `${method} ${url}`);
      if (expected === 200 && cookie) assert.match(body, /No players yet/);
      context.diagnostic(`${method} ${url} legacy=${old.status} Next=${response.status} Allow=${response.headers.get("allow") ?? "-"}`);
    }
    rmSync(statePath);
    const warm = await requestRaw(path, { cookie: memberCookie });
    assert.equal(warm.status, (await legacy({ url: path, method: "GET", headers: { host: config.host, cookie: memberCookie } })).status);
    assert.match(await warm.text(), /No players yet/);
    context.diagnostic("Missing state.json: cold legacy startup throws ENOENT, cold Next returns 500, both warmed handlers return 200.");
    save();
    rmSync(directoryPath);
    const unavailable = await requestRaw(path, { cookie: memberCookie });
    const old = await legacy({ url: path, method: "GET", headers: { host: config.host, cookie: memberCookie } });
    assert.deepEqual([unavailable.status, await unavailable.text()], [503, old.body]);
    assert.equal(old.status, 503);
    context.diagnostic("Missing directory.json: legacy=503 Next=503");
    restoreDirectory();
  });

  await context.test("served leaderboard maps legacy standings, Bankruptcy Court and motion", async () => {
    writeFileSync(directoryPath, JSON.stringify({ version: 1, channel: "C123", updatedAt: new Date(authTime).toISOString(),
      memberIds: ["U123", "U789"], profiles: { U123: { name: "<A & B>" } } }));
    const markets = { fixture: market };
    const ranked = await load({ markets, players: { U105: player(60), U103: player(100), U104: player(70), U789: player(98), U123: player(45) } });
    assert.deepEqual([...ranked.matchAll(/class="(?:pod|lrow)-name"><a href="\/players\/(\w+)"/g)].map(([, id]) => id),
      ["U123", "U103", "U789", "U104", "U105"]);
    assert.match(ranked, /class="pod-eq">145/);
    const court = await load({ markets, players: { U123: player(45), U102: player(50, 2), U103: player(49, 1) } });
    assert.match(court, /<b>3<\/b> resets/);
    for (const name of ["&lt;A &amp; B&gt;", "U103"]) assert.ok(court.includes(`<b>${name}</b> <span class="pill lb-bust-flag">Under 50</span>`));
    assert.doesNotMatch(court, /<b>U102<\/b> <span class="pill lb-bust-flag">/);
    assert.match(court, /×2<em>Repeat offender<\/em>/);
    assert.deepEqual([...court.matchAll(/<progress class="lb-reset-bar" aria-hidden="true" max="2" value="([12])"/g)].map(([, value]) => value), ["2", "1"]);
    assert.match(court, /id="court-h"[^>]*><svg(?=[^>]* aria-hidden="true")(?=[^>]* focusable="false")[^>]*>/);
    const overflow = await load({ markets, players: { U123: player(Number.MAX_SAFE_INTEGER), U102: player(100) } });
    assert.match(overflow, /1 player couldn&#x27;t be ranked/);
    assert.match(overflow, /class="pod-name"><a href="\/players\/U102">U102</);
    assert.match(await load(), /No players yet[\s\S]*<b>0<\/b> resets/);
    const ties = await load({ players: { U102: player(300), U101: player(300), U100: player(100), U123: player(100), U789: player(100) } });
    assert.match(ties, /class="pod pod-1"(?:(?!<\/div>)[\s\S])*class="pod-name"><a href="\/players\/U101">U101<(?:(?!<\/div>)[\s\S])*class="pod-sub">Tied/);
    assert.deepEqual(ties.match(/class="lrow-eq">100<\/b><small>Tied/g)?.length, 2);
    assert.deepEqual((await load({ players: { U102: player(300), U123: player(200), U103: player(100) } }))
      .match(/class="pod pod-[123] is-me"/g), ['class="pod pod-2 is-me"']);
    const css = await (await requestRaw("/site.css", {})).text();
    assert.ok(css.includes(LEADERBOARD_MOTION_STYLES));
    const animated = [...LEADERBOARD_MOTION_STYLES.matchAll(/^([^{}]+)\{[^{}]*animation:\s*lb-/gm)].map(([, selector]) => selector.trim());
    const reduced = /@media \(prefers-reduced-motion:reduce\)\s*\{([^{}]+)\{animation:none\}/.exec(LEADERBOARD_MOTION_STYLES);
    assert.ok(reduced && animated.length > 0);
    assert.deepEqual(new Set(reduced[1].split(",").map(selector => selector.trim())), new Set(animated));
  });

  await context.test("leaderboard shares one snapshot and isolates cash in HTML, RSC and both prefetch segments", async () => {
    const reads = join(home, "state-reads");
    const secondCookie = signer.sign(SESSION_COOKIE, { userId: "U789" }, 43_200).split(";")[0];
    save({ themeOverride: "christmas", markets: { fixture: { ...market, positions: {
      U123: market.positions.U123, U789: market.positions.U123,
    } } }, players: { U101: player(500_000), U102: player(400_000), U103: player(300_000), U123: player(153_579, 2), U789: player(246_802, 1) } });
    const shell = readFileSync(join(site, ".next/server/app/leaderboard.html"), "utf8");
    assert.match(shell, /<form class="sign-out" action="\/auth\/logout" method="post"><button>Sign out<\/button>/);
    const pageKey = "/leaderboard/__PAGE__";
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
      assert.match(body, /data-theme="christmas"><div class="theme-fx theme-fx-christmas"[^>]*><span class="snow-layer"><\/span><\/div><header class="top">/);
      assert.deepEqual([...body.matchAll(/class="lrow-bal">[^]*?<\/svg>([\d,]+)/g)].map(([, cash]) => cash), [own]);
      assert.equal((body.slice(shell.length).match(/href="\/leaderboard" class="(?:nav-a|tab) is-on" aria-current="page"/g) ?? []).length, 2);
      checkHtml(body, response);
    }
    const simultaneous = await Promise.all([memberCookie, secondCookie].map(async cookie =>
      (await requestRaw(path, { cookie })).text()));
    assert.deepEqual(simultaneous.map(body => [...body.matchAll(/class="lrow-bal">[^]*?<\/svg>([\d,]+)/g)].map(([, cash]) => cash)),
      [["153,579"], ["246,802"]]);
    rmSync(reads);
    restoreDirectory();
    save();
    context.diagnostic("Both members matched the prerendered shell. Each authenticated request opened state.json once. Signed-out requests never opened it.");
  });
}
