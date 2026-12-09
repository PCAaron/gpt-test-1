import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";

const cookieName = "creator_session";
const duration = 8 * 60 * 60;

export function workspaceSetting(name: string, id: string): string | undefined {
  return process.env[`CREATOR_${id.toUpperCase().replaceAll("-", "_")}_${name}`]?.trim() || undefined;
}

function credential(id: string): string | undefined {
  if (!/^[a-z][a-z0-9-]{0,30}$/.test(id)) return;
  const value = workspaceSetting("ACCESS_KEY", id);
  return value && value.length >= 24 ? value : undefined;
}

function signature(payload: string, token: string) {
  const secret = process.env.CREATOR_SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error("CREATOR_SESSION_SECRET must be at least 32 characters.");
  return createHmac("sha256", secret).update(payload).update(".").update(token).digest("base64url");
}

function same(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function login(id: string, presented: string): Promise<boolean> {
  const token = credential(id);
  if (!token || !same(token, presented)) return false;
  const payload = `${id}.${Math.floor(Date.now() / 1000) + duration}`;
  (await cookies()).set(cookieName, `${payload}.${signature(payload, token)}`, {
    httpOnly: true, path: "/", sameSite: "lax",
    secure: process.env.NODE_ENV === "production" && process.env.CREATOR_LOOPBACK_HTTP !== "1",
    maxAge: duration,
  });
  return true;
}

export async function workspaceSession(): Promise<string | null> {
  const value = (await cookies()).get(cookieName)?.value;
  if (!value) return null;
  const [id, expires, signed, extra] = value.split(".");
  if (!id || !signed || extra !== undefined || !/^\d{10}$/.test(expires ?? "")) return null;
  if (Number(expires) <= Math.floor(Date.now() / 1000)) return null;
  const token = credential(id);
  return token && same(signature(`${id}.${expires}`, token), signed) ? id : null;
}

export async function logout() {
  (await cookies()).delete(cookieName);
}
