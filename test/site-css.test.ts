import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { allowedThemeTokens, themes } from "@monyo-markets/contract";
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

test("reduced motion disables every lobby animation", () => {
  const disabled = new Set<string>();
  const animated = new Map<string, string>();
  css.walkDecls("animation", declaration => {
    const rule = declaration.parent;
    if (rule?.type !== "rule") return;
    const scope = rule.parent;
    if (scope?.type === "root" && /^(?:lobby-|ping\b)/.test(declaration.value)) {
      for (const selector of rule.selectors) animated.set(selector, declaration.value);
    }
    if (reducedMotion(rule) && declaration.value === "none") {
      for (const selector of rule.selectors) disabled.add(selector);
    }
  });
  assert.ok(animated.size > 0, "Missing lobby animation rules");
  for (const selector of animated.keys()) assert.ok(disabled.has(selector), selector);
});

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
  const hidden = new Set<string>();
  root.walkDecls("display", declaration => {
    const rule = declaration.parent;
    if (rule?.type === "rule" && reducedMotion(rule) && declaration.value === "none") hidden.add(rule.selector);
  });
  for (const name of ["ticker-scroll", "animate-tag-wiggle", "animate-closing-throb", "animate-locked-stripes",
    "animate-live-pulse", "odds-shine", "animate-step-rise", "animate-crown-bob", "animate-row-glow", "animate-gavel-strike",
    "animate-court-shake", "results-confetti", "animate-stamp-slam", "animate-upset-shake", ...themes.map(({ name }) => `theme-fx-${name}`)]) {
    assert.ok([...animated].some(selector => selector.includes(name)), `Missing animated rule: ${name}`);
  }
  // Seasonal decorations are hidden as a whole, so their animations need no rule of their own.
  const decoration = /\.theme-fx-[\w-]+/;
  for (const selector of animated) assert.ok(disabled.has(selector) || (decoration.test(selector) && hidden.has(".theme-fx")), selector);
});

test("result and winner colors use tokens themes cannot override", () => {
  const allowed = new Set<string>(allowedThemeTokens);
  const globals = postcss.parse(readFileSync(tailwindEntry, "utf8"));
  const card = readFileSync(new URL("../apps/site/app/results/result-card.tsx", import.meta.url), "utf8");
  const tokens = (text: string) => [...new Set([...text.matchAll(/var\((--[\w-]+)\)/g)].map(([, token]) => token))];
  for (const [name, expected] of [
    ["bg-res-win", ["--win-fill"]], ["bg-stamp", ["--win-fill"]], ["results-confetti", ["--win-fill", "--yes-fill", "--hype-2"]],
  ] as const) {
    const utility = globals.nodes.find(node => node.type === "atrule" && node.name === "utility" && node.params === name);
    assert.ok(utility?.type === "atrule", `Missing @utility ${name}`);
    assert.deepEqual(tokens(utility.toString()), expected, name);
  }
  for (const winner of ["bg-res-win", "bg-stamp", "results-confetti", "text-win", "bg-win-fill", "border-win-line", "var(--win-fill)"]) {
    assert.ok(card.includes(winner), winner);
  }
  const aliases = [...card.matchAll(/(?:^|[\s"`:])(?:text|bg|border|from|to|fill|stroke)-([a-z][\w-]*)/g)].map(([, alias]) => `--${alias}`);
  for (const token of [...tokens(card), ...aliases]) assert.ok(!allowed.has(token), token);
});

test("reduced motion hides theme decorations", () => {
  const hidden: string[] = [];
  postcss.parse(readFileSync(tailwindEntry, "utf8")).walkDecls("display", ({ parent, value }) => {
    if (parent?.type === "rule" && reducedMotion(parent) && value === "none") hidden.push(...parent.selectors);
  });
  assert.ok(hidden.includes(".theme-fx"), "reduced motion must hide .theme-fx");
});

test("lobby odds backdrops use base closing-soon colors", () => {
  const globals = postcss.parse(readFileSync(tailwindEntry, "utf8"));
  const atRule = (name: string, params: string) => {
    const found = globals.nodes.find(node => node.type === "atrule" && node.name === name && node.params === params);
    assert.ok(found?.type === "atrule", `Missing @${name} ${params}`);
    return found;
  };
  const throb = atRule("keyframes", "lobby-closing-throb").nodes?.find(node => node.type === "rule" && node.selector === "50%");
  assert.ok(throb?.type === "rule", "Missing closing throb 50% frame");
  for (const [container, property, expected] of [
    [atRule("utility", "bg-soon-card"), "background", /linear-gradient\(160deg,\s*var\(--base-soon-tint\)/],
    [atRule("utility", "bg-feature-card"), "background", /color-mix\(in srgb,\s*var\(--base-soon-fill\) 20%/],
    [throb, "box-shadow", /color-mix\(in srgb,\s*var\(--base-soon-fill\) 18%,\s*transparent\)/],
  ] as const) {
    const value = container.nodes?.find(node => node.type === "decl" && node.prop === property);
    assert.ok(value?.type === "decl", property);
    assert.match(value.value, expected, property);
    assert.doesNotMatch(value.value, /var\(--soon-(?:fill|tint)\b/, property);
  }
});
