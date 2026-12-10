export function isAdminId(value: unknown): value is string {
  return typeof value === "string" && /^[UW][A-Z0-9]{2,}$/.test(value);
}
