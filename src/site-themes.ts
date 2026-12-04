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
  decoration: "snow" | null;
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
    if (!/^[a-z][a-z0-9-]*$/.test(theme.name)) throw new Error(`Invalid theme name: ${theme.name}`);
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

export const themes = defineThemes([{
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
}]);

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
