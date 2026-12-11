import { HubError } from "./errors.js";

export function oneOf<T extends string>(value: unknown, allowed: readonly T[], label: string): T {
  if (typeof value === "string" && (allowed as readonly string[]).includes(value)) return value as T;
  throw new HubError("validation", `${label} must be one of: ${allowed.join(", ")}`);
}

export function optionalOneOf<T extends string>(
  value: unknown,
  allowed: readonly T[],
  label: string,
): T | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  return oneOf(value, allowed, label);
}

export function requireText(value: unknown, label: string, max = 500): string {
  if (typeof value !== "string") throw new HubError("validation", `${label} is required`);
  const text = value.trim();
  if (!text) throw new HubError("validation", `${label} is required`);
  if (text.length > max) throw new HubError("validation", `${label} is too long`);
  return text;
}

export function optionalText(value: unknown, label: string, max = 500): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new HubError("validation", `${label} must be text`);
  const text = value.trim();
  if (text.length > max) throw new HubError("validation", `${label} is too long`);
  return text;
}

export function requireEmail(value: unknown): string {
  const email = requireText(value, "Email", 320).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HubError("validation", "Enter a valid email");
  return email;
}

export function requirePassword(value: unknown): string {
  if (typeof value !== "string" || value.length < 8) {
    throw new HubError("validation", "Password must be at least 8 characters");
  }
  if (value.length > 200) throw new HubError("validation", "Password is too long");
  return value;
}

export function requireUrl(value: unknown): string {
  const text = requireText(value, "URL", 2000);
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new HubError("validation", "URL must be an absolute http(s) URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new HubError("validation", "URL must be an absolute http(s) URL");
  }
  return url.toString();
}

export function optionalUrl(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  return requireUrl(value);
}

export function stringList(value: unknown): string[] {
  const raw = Array.isArray(value)
    ? value.map((item) => String(item))
    : typeof value === "string"
      ? value.split(",")
      : [];
  const seen = new Set<string>();
  for (const item of raw) {
    const text = item.trim().toLowerCase();
    if (text) seen.add(text);
  }
  return [...seen];
}

export function requireInt(value: unknown, label: string, min: number, max: number): number {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new HubError("validation", `${label} must be an integer from ${min} to ${max}`);
  }
  return number;
}

export function optionalInt(value: unknown, label: string, min: number, max: number): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  return requireInt(value, label, min, max);
}

export function requireNumber(value: unknown, label: string): number {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  if (!Number.isFinite(number)) throw new HubError("validation", `${label} must be a number`);
  return number;
}

export function assertNoPassword(input: object): void {
  for (const key of Object.keys(input)) {
    if (key.toLowerCase() === "password" || key.toLowerCase() === "secret" || key.toLowerCase() === "plaintext") {
      throw new HubError(
        "validation",
        "Do not send passwords. Store a login identifier and a password-manager reference only.",
      );
    }
  }
}

export function parseStringArray(value: unknown): string[] {
  if (typeof value !== "string" || !value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    return [];
  }
}

export function likeContains(value: string): string {
  const escaped = value.trim().toLowerCase().replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");
  return `%${escaped}%`;
}
