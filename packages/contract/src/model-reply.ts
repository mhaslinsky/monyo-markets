type JsonObject = Record<string, unknown>;

export function replyObject(text: string): JsonObject | "not JSON" | "multiple objects" {
  let object: JsonObject | undefined;
  let start = 0;
  let depth = 0;
  let quoted = false;
  let escaped = false;

  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (depth === 0) {
      if (char === "{" || char === "[") {
        start = index;
        depth = 1;
      }
      continue;
    }

    if (quoted) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') quoted = false;
      continue;
    }
    if (char === '"') quoted = true;
    if (char === "{" || char === "[") depth++;
    if (char !== "}" && char !== "]") continue;
    depth--;
    if (depth !== 0 || text[start] !== "{") continue;

    try {
      const candidate: JsonObject = JSON.parse(text.slice(start, index + 1));
      if (object) return "multiple objects";
      object = candidate;
    } catch {
      return "not JSON";
    }
  }

  return depth === 0 && object ? object : "not JSON";
}
