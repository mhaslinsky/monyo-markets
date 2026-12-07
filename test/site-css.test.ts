import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { allowedThemeTokens } from "@monyo-markets/contract";
import tailwindPostcss from "@tailwindcss/postcss";
import postcss from "postcss";
import type { AcceptedPlugin, AtRule, Node, Rule } from "postcss";

const css = postcss.parse(readFileSync(new URL("../apps/site/public/site.css", import.meta.url), "utf8"));
const tailwindEntry = fileURLToPath(new URL("../apps/site/app/globals.css", import.meta.url));

function reducedMotion(rule: Rule) {
  const scope = rule.parent;
  return scope?.type === "atrule" && scope.parent?.type === "root" &&
    scope.name === "media" && /^\(prefers-reduced-motion:\s*reduce\)$/.test(scope.params);
}

for (const [page, animation] of [
  ["lobby", /^(?:lobby-|ping\b)/],
  ["results", /^(?:results-|fall\b)/],
] as const) {
  test(`reduced motion disables every ${page} animation`, () => {
    const disabled = new Set<string>();
    const animated = new Map<string, string>();
    css.walkDecls("animation", declaration => {
      const rule = declaration.parent;
      if (rule?.type !== "rule") return;
      const scope = rule.parent;
      if (scope?.type === "root" && animation.test(declaration.value)) {
        for (const selector of rule.selectors) animated.set(selector, declaration.value);
      }
      if (reducedMotion(rule) && declaration.value === "none") {
        for (const selector of rule.selectors) disabled.add(selector);
      }
    });
    assert.ok(animated.size > 0, `Missing ${page} animation rules`);
    if (page === "results") {
      for (const [selector, names] of [
        [".confetti", /^fall\b/], [".p-results .stamp", /^results-stamp-slam\b/],
        [".p-results .pill-upset", /^results-upset-shake\b/],
        [".p-results .confetti", /^results-confetti-burst\b[^,]*,\s*fall\b/],
      ] as const) assert.match(animated.get(selector) ?? "", names, selector);
    }
    for (const selector of animated.keys()) assert.ok(disabled.has(selector), selector);
  });
}

test("reduced motion disables every animation in the compiled Tailwind CSS", async () => {
  // The plugin is typed against its own nested copy of postcss, which differs only in patch version.
  const { root } = await postcss([tailwindPostcss() as unknown as AcceptedPlugin]).process(readFileSync(tailwindEntry, "utf8"), { from: tailwindEntry });
  const ancestors = (node: Node) => {
    const chain = [];
    for (let scope = node.parent; scope; scope = scope.parent) chain.push(scope);
    return chain;
  };
  const disabled = new Set<string>();
  const animated = new Set<string>();
  root.walkDecls("animation", declaration => {
    const chain = ancestors(declaration);
    const rule = chain.find(scope => scope.type === "rule") as Rule | undefined;
    assert.ok(rule, `${declaration} has no selector`);
    const reduced = chain.some(scope => scope.type === "atrule" && (scope as AtRule).name === "media" &&
      /^\(prefers-reduced-motion:\s*reduce\)$/.test((scope as AtRule).params));
    if (reduced && declaration.value === "none") disabled.add(rule.selector);
    else if (!reduced && declaration.value !== "none") animated.add(rule.selector);
  });
  assert.ok(animated.size > 0, "Missing animated Tailwind rules");
  for (const selector of animated) assert.ok(disabled.has(selector), selector);
});

test("result and winner colors use tokens themes cannot override", () => {
  const allowed = new Set<string>(allowedThemeTokens);
  for (const [selector, expected] of [
    [".res-win", ["--win-fill"]], [".res-ribbon", ["--win"]],
    [".res.is-won", ["--win-line"]], [".rc-win", ["--win-fill"]],
    [".rc-crown", ["--win"]], [".rc-tag", ["--win-fill"]],
    [".res-paid b", ["--mono", "--win"]], [".p-results .pill-final", ["--win-fill"]],
    [".stamp", ["--win-fill"]], [".confetti", ["--win-fill", "--yes-fill", "--hype-2"]],
  ] as const) {
    const rule = css.nodes.find(node => node.type === "rule" && node.selector === selector);
    assert.ok(rule?.type === "rule", `Missing rule: ${selector}`);
    const tokens = new Set<string>();
    rule.walkDecls(declaration => {
      for (const [, token] of declaration.value.matchAll(/var\((--[\w-]+)\)/g)) tokens.add(token);
    });
    assert.deepEqual([...tokens], expected, selector);
    assert.ok([...tokens].every(token => !allowed.has(token)), selector);
  }
});

test("reduced motion hides theme decorations", () => {
  const hidden: string[] = [];
  css.walkDecls("display", ({ parent, value }) => {
    if (parent?.type === "rule" && reducedMotion(parent) && value === "none") hidden.push(...parent.selectors);
  });
  assert.ok(hidden.includes(".theme-fx"), "reduced motion must hide .theme-fx");
});

test("lobby odds backdrops use base closing-soon colors", () => {
  const keyframes = css.nodes.find(node => node.type === "atrule" && node.name === "keyframes" && node.params === "lobby-closing-throb");
  assert.ok(keyframes?.type === "atrule");
  for (const [container, selector, property, expected] of [
    [css, ".mkt.is-soon", "background", /linear-gradient\(160deg,var\(--base-soon-tint\)/],
    [css, ".feature", "background", /color-mix\(in srgb,var\(--base-soon-fill\) 20%/],
    [keyframes, "50%", "box-shadow", /color-mix\(in srgb,var\(--base-soon-fill\) 18%,transparent\)/],
  ] as const) {
    const rule = container.nodes?.find(node => node.type === "rule" && node.selector === selector);
    assert.ok(rule?.type === "rule", selector);
    const value = rule.nodes.find(node => node.type === "decl" && node.prop === property);
    assert.ok(value?.type === "decl", selector);
    assert.match(value.value, expected, selector);
    assert.doesNotMatch(value.value, /var\(--soon-(?:fill|tint)\b/, selector);
  }
});
