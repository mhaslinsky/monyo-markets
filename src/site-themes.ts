export const allowedThemeTokens = [
  "--live", "--gold", "--gold-fill", "--gold-tint", "--gold-line",
  "--soon", "--soon-fill", "--soon-tint", "--soon-line", "--glow-1", "--glow-2",
] as const;

export type SiteTheme = {
  name: string;
  kind: "holiday" | "season";
  start: { month: number; day: number };
  end: { month: number; day: number };
  light: Readonly<Record<string, string>>;
  dark: Readonly<Record<string, string>>;
  decoration: "snow" | "light-snow" | "petals" | "sun-glare" | "leaves" | "fireworks" | "hearts" | null;
  banner: string;
};

const hexColor = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const colorNumber = String.raw`[+-]?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)`;
const colorChannels = [colorNumber, colorNumber, colorNumber].join(String.raw`\s*,\s*`);
const rgb = String.raw`rgb\(\s*${colorChannels}\s*\)`;
const rgba = String.raw`rgba\(\s*${colorChannels}\s*,\s*${colorNumber}\s*\)`;
const rgbColor = new RegExp(`^(?:${rgb}|${rgba})$`, "i");

export function defineThemes(definitions: readonly SiteTheme[]): readonly SiteTheme[] {
  const allowed = new Set<string>(allowedThemeTokens);
  for (const theme of definitions) {
    if (!/^[a-z][a-z0-9-]*$/.test(theme.name) || theme.name === "off" || theme.name === "auto") {
      throw new Error(`Invalid theme name: ${theme.name}`);
    }
    for (const tokens of [theme.light, theme.dark]) {
      for (const [token, value] of Object.entries(tokens)) {
        if (!allowed.has(token)) throw new Error(`Theme ${theme.name} cannot override ${token}`);
        if (!hexColor.test(value) && !rgbColor.test(value)) {
          throw new Error(`Theme ${theme.name} has an invalid color for ${token}`);
        }
      }
    }
  }
  return definitions.toSorted((left, right) => Number(right.kind === "holiday") - Number(left.kind === "holiday"));
}

const christmas = {
  name: "christmas",
  kind: "holiday",
  start: { month: 12, day: 1 },
  end: { month: 12, day: 26 },
  light: {
    "--live": "#b91c36",
    "--gold": "#14583e",
    "--gold-fill": "#75ca9b",
    "--gold-tint": "#e1f4e8",
    "--gold-line": "#76aa8d",
    "--soon": "#9e1836",
    "--soon-fill": "#f18b99",
    "--soon-tint": "#ffedf0",
    "--soon-line": "#db98a7",
    "--glow-1": "rgba(185,28,54,.16)",
    "--glow-2": "rgba(28,138,85,.20)",
  },
  dark: {
    "--live": "#bd2544",
    "--gold": "#91dfb2",
    "--gold-fill": "#83d2a5",
    "--gold-tint": "rgba(94,202,145,.13)",
    "--gold-line": "rgba(94,202,145,.46)",
    "--soon": "#ff9eae",
    "--soon-fill": "#ef8196",
    "--soon-tint": "rgba(239,129,150,.13)",
    "--soon-line": "rgba(239,129,150,.45)",
    "--glow-1": "rgba(185,28,54,.29)",
    "--glow-2": "rgba(36,157,99,.21)",
  },
  decoration: "snow",
  banner: "Have a merry Christmas!",
} satisfies SiteTheme;

const seasons = [
  {
    name: "winter",
    kind: "season",
    start: { month: 12, day: 21 },
    end: { month: 3, day: 19 },
    light: {
      "--gold": "#204f77", "--gold-tint": "#e3f1fb", "--gold-line": "#90b7d2",
      "--soon": "#36568a",
      "--glow-1": "rgba(63,132,194,.19)", "--glow-2": "rgba(75,168,201,.17)",
    },
    dark: {
      "--gold": "#a9ddff", "--gold-tint": "rgba(110,186,235,.14)", "--gold-line": "#4b7898",
      "--soon": "#b5ceff",
      "--glow-1": "rgba(65,135,206,.26)", "--glow-2": "rgba(65,173,215,.18)",
    },
    decoration: "light-snow",
    banner: "Winter has arrived.",
  },
  {
    name: "spring",
    kind: "season",
    start: { month: 3, day: 20 },
    end: { month: 6, day: 20 },
    light: {
      "--gold": "#2b631c", "--gold-tint": "#e9f5de", "--gold-line": "#8db87c",
      "--soon": "#8d2b58",
      "--glow-1": "rgba(100,161,61,.22)", "--glow-2": "rgba(212,92,153,.19)",
    },
    dark: {
      "--gold": "#b1e98d", "--gold-tint": "rgba(124,207,97,.14)", "--gold-line": "#5f8851",
      "--soon": "#ffadd1",
      "--glow-1": "rgba(103,186,66,.24)", "--glow-2": "rgba(218,86,151,.22)",
    },
    decoration: "petals",
    banner: "Spring is in bloom.",
  },
  {
    name: "summer",
    kind: "season",
    start: { month: 6, day: 21 },
    end: { month: 9, day: 21 },
    light: {
      "--gold": "#765000", "--gold-tint": "#fff4ce", "--gold-line": "#c4a64b",
      "--soon": "#08645f",
      "--glow-1": "rgba(222,166,36,.24)", "--glow-2": "rgba(30,158,155,.19)",
    },
    dark: {
      "--gold": "#ffe083", "--gold-tint": "rgba(248,196,63,.14)", "--gold-line": "#94762c",
      "--soon": "#8ce7db",
      "--glow-1": "rgba(231,163,36,.24)", "--glow-2": "rgba(25,173,164,.21)",
    },
    decoration: "sun-glare",
    banner: "Summer is here.",
  },
  {
    name: "fall",
    kind: "season",
    start: { month: 9, day: 22 },
    end: { month: 12, day: 20 },
    light: {
      "--gold": "#883f0d", "--gold-tint": "#ffeddc", "--gold-line": "#cd9a6d",
      "--soon": "#962d31",
      "--glow-1": "rgba(220,119,35,.23)", "--glow-2": "rgba(187,56,49,.17)",
    },
    dark: {
      "--gold": "#ffc089", "--gold-tint": "rgba(239,148,76,.14)", "--gold-line": "#a47045",
      "--soon": "#ffad9f",
      "--glow-1": "rgba(232,116,37,.25)", "--glow-2": "rgba(200,64,54,.22)",
    },
    decoration: "leaves",
    banner: "The leaves are turning.",
  },
] satisfies SiteTheme[];

const holidays = [{
  name: "new-year",
  kind: "holiday",
  start: { month: 12, day: 27 },
  end: { month: 1, day: 2 },
  light: {
    "--live": "#795500",
    "--gold": "#6d4a00",
    "--gold-fill": "#d9a52d",
    "--gold-tint": "#fff2cf",
    "--gold-line": "#c3a053",
    "--soon": "#455168",
  },
  dark: {
    "--live": "#996d16",
    "--gold": "#ffdc82",
    "--gold-fill": "#e8b94c",
    "--gold-tint": "rgba(232,185,76,.15)",
    "--gold-line": "rgba(232,185,76,.47)",
    "--soon": "#d1dceb",
  },
  decoration: "fireworks",
  banner: "Happy New Year!",
}, {
  name: "valentines",
  kind: "holiday",
  start: { month: 2, day: 7 },
  end: { month: 2, day: 14 },
  light: {
    "--live": "#b12341",
    "--gold": "#922554",
    "--gold-fill": "#eb83af",
    "--gold-tint": "#fce6ef",
    "--gold-line": "#d391ad",
    "--soon": "#9e2439",
  },
  dark: {
    "--live": "#b82d49",
    "--gold": "#ffadd1",
    "--gold-fill": "#ed85b3",
    "--gold-tint": "rgba(237,133,179,.16)",
    "--gold-line": "rgba(237,133,179,.43)",
    "--soon": "#ffacb7",
  },
  decoration: "hearts",
  banner: "Happy Valentine's Day!",
}] satisfies SiteTheme[];

export const themes = defineThemes([christmas, ...holidays, ...seasons]);

export const themeOptions = `Themes: ${themes.map(({ name }) => name).join(", ")}. Also: off, auto`;

export function isThemeOverride(value: unknown): value is string {
  return value === "off" || themes.some(({ name }) => name === value);
}

const easternDate = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", month: "2-digit", day: "2-digit",
});

function calendarDay({ month, day }: SiteTheme["start"]): number {
  return month * 100 + day;
}

export function activeTheme(now: number, override?: string): SiteTheme | undefined {
  return pickTheme(themes, now, override);
}

export function pickTheme(definitions: readonly SiteTheme[], now: number, override?: string): SiteTheme | undefined {
  if (override === "off") return undefined;
  const forced = definitions.find((theme) => theme.name === override);
  if (forced) return forced;
  if (!Number.isFinite(new Date(now).getTime())) return undefined;

  const parts = easternDate.formatToParts(now);
  const month = Number(parts.find(({ type }) => type === "month")?.value);
  const day = Number(parts.find(({ type }) => type === "day")?.value);
  const today = calendarDay({ month, day });
  return definitions.find(({ start, end }) => {
    const first = calendarDay(start);
    const last = calendarDay(end);
    return first <= last ? today >= first && today <= last : today >= first || today <= last;
  });
}
