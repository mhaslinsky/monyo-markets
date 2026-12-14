import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { allowedThemeTokens, themes } from "@monyo-markets/contract";
import tailwindPostcss from "@tailwindcss/postcss";
import postcss from "postcss";
import type { AcceptedPlugin, AtRule, Node, Rule } from "postcss";

const tailwindEntry = fileURLToPath(new URL("../apps/site/app/globals.css", import.meta.url));

function reducedMotion(rule: Rule) {
  const scope = rule.parent;
  return scope?.type === "atrule" && scope.parent?.type === "root" &&
    scope.name === "media" && /^\(prefers-reduced-motion:\s*reduce\)$/.test(scope.params);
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
  const unguarded = new Set<string>();
  root.walkDecls("animation", declaration => {
    const chain = ancestors(declaration);
    const rule = chain.find(scope => scope.type === "rule") as Rule | undefined;
    assert.ok(rule, `${declaration} has no selector`);
    const motion = chain.find(scope => scope.type === "atrule" && (scope as AtRule).name === "media" &&
      /^\(prefers-reduced-motion:\s*(?:reduce|no-preference)\)$/.test((scope as AtRule).params)) as AtRule | undefined;
    if (declaration.value === "none") {
      if (motion?.params.endsWith("reduce)")) disabled.add(rule.selector);
      return;
    }
    animated.add(rule.selector);
    if (!motion?.params.endsWith("no-preference)")) unguarded.add(rule.selector);
  });
  const hidden = new Set<string>();
  root.walkDecls("display", declaration => {
    const rule = declaration.parent;
    if (rule?.type === "rule" && reducedMotion(rule) && declaration.value === "none") hidden.add(rule.selector);
  });
  for (const name of [".dot::after", ".clock[data-close-at].is-final .clock-cell b", "ticker-scroll", "animate-tag-wiggle", "animate-closing-throb", "animate-locked-stripes",
    "animate-live-pulse", "odds-shine", "animate-step-rise", "animate-crown-bob", "animate-row-glow", "animate-gavel-strike",
    "animate-court-shake", "results-confetti", "animate-stamp-slam", "animate-upset-shake", ...themes.map(({ name }) => `theme-fx-${name}`)]) {
    assert.ok([...animated].some(selector => selector.includes(name)), `Missing animated rule: ${name}`);
  }
  // Seasonal decorations are hidden as a whole, so their animations need no rule of their own.
  const decoration = /\.theme-fx-[\w-]+/;
  for (const selector of unguarded) assert.ok(disabled.has(selector) || (decoration.test(selector) && hidden.has(".theme-fx")), selector);
});

test("Bonyo no longer sways", () => {
  postcss.parse(readFileSync(tailwindEntry, "utf8")).walkAtRules(rule => {
    assert.notEqual(rule.params, "bonyo-sway");
    assert.notEqual(rule.params, "animate-bonyo-sway");
  });
});

test("result and winner colors use tokens themes cannot override", () => {
  const allowed = new Set<string>(allowedThemeTokens);
  const globals = postcss.parse(readFileSync(tailwindEntry, "utf8"));
  const card = readFileSync(new URL("../apps/site/app/(site)/results/result-card.tsx", import.meta.url), "utf8");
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

test("every dark rule follows the device unless Light is picked, and always applies when Dark is picked", async () => {
  const { root } = await postcss([tailwindPostcss() as unknown as AcceptedPlugin]).process(readFileSync(tailwindEntry, "utf8"), { from: tailwindEntry });
  const deviceDark = new Map<string, string>();
  const pickedDark = new Map<string, string>();
  root.walkRules(rule => {
    const media = rule.parent?.type === "atrule" ? (rule.parent as AtRule).params : undefined;
    if (media?.includes("prefers-color-scheme")) {
      assert.equal(media, "(prefers-color-scheme: dark)");
      const prefix = ':where(:root:not([data-color-mode="light"])) ';
      assert.ok(rule.selector.startsWith(prefix), rule.selector);
      deviceDark.set(rule.selector.slice(prefix.length), rule.nodes.join(";"));
    } else if (rule.selector.startsWith(':where(:root[data-color-mode="dark"]) ')) {
      pickedDark.set(rule.selector.slice(':where(:root[data-color-mode="dark"]) '.length), rule.nodes.join(";"));
    }
  });
  assert.ok(deviceDark.size >= 14, `only ${deviceDark.size} dark rules`);
  // Lowering nests the selector in :is(), which drops any rule ending in a pseudo-element.
  for (const selector of deviceDark.keys()) assert.doesNotMatch(selector, /::?(?:before|after)\b/, selector);
  assert.deepEqual(pickedDark, deviceDark);
});
