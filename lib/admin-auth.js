import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { HttpError } from "./http.js";

// 관리자 로그인: Vercel 환경변수 ADMIN_PASSWORD 와 비교하고, 서명한 토큰(8시간 유효)을 발급합니다.
// 토큰 서명 키는 ADMIN_SESSION_SECRET(없으면 ADMIN_PASSWORD)입니다. 비밀번호를 바꾸면 기존 토큰은 모두 무효가 됩니다.
const TOKEN_TTL_MS = 8 * 60 * 60 * 1000;
const MIN_PASSWORD_LENGTH = 12;

function adminPassword() {
  const password = process.env.ADMIN_PASSWORD;
  if (!password) throw new HttpError(503, "관리자 비밀번호(ADMIN_PASSWORD)가 서버에 설정되지 않았습니다.");
  if (password.length < MIN_PASSWORD_LENGTH) throw new HttpError(503, `관리자 비밀번호는 ${MIN_PASSWORD_LENGTH}자 이상으로 설정해 주세요.`);
  return password;
}

function signingKey() {
  return `${process.env.ADMIN_SESSION_SECRET || ""}|${adminPassword()}`;
}

function sign(payload) {
  return createHmac("sha256", signingKey()).update(payload).digest("base64url");
}

function sameText(a, b) {
  const left = createHash("sha256").update(String(a)).digest();
  const right = createHash("sha256").update(String(b)).digest();
  return timingSafeEqual(left, right);
}

export async function login(password) {
  const expected = adminPassword();
  if (typeof password !== "string" || !sameText(password, expected)) {
    // 무차별 대입을 늦추기 위해 실패 응답을 지연합니다.
    await new Promise((resolve) => setTimeout(resolve, process.env.NODE_ENV === "test" ? 0 : 800));
    throw new HttpError(401, "비밀번호가 올바르지 않습니다.");
  }
  return issueToken({ role: "admin" });
}

// 관리자·코더 공통: 서명한 토큰 발급 (8시간 유효)
export function issueToken(claims) {
  const expiresAt = Date.now() + TOKEN_TTL_MS;
  const payload = Buffer.from(JSON.stringify({ ...claims, exp: expiresAt })).toString("base64url");
  return { token: `${payload}.${sign(payload)}`, expiresAt: new Date(expiresAt).toISOString() };
}

// 토큰을 확인해 내용(role 등)을 돌려줍니다. 토큰이 없거나 틀리면 null.
export function readToken(request) {
  const header = request.headers.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const [payload, signature] = token.split(".");
  if (!payload || !signature || !sameText(signature, sign(payload))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return Number.isFinite(data.exp) && data.exp >= Date.now() ? data : null;
  } catch {
    return null;
  }
}

export function requireAdmin(request) {
  const header = request.headers.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const [payload, signature] = token.split(".");
  if (!payload || !signature || !sameText(signature, sign(payload))) throw new HttpError(401, "관리자 로그인이 필요합니다.");
  let data;
  try {
    data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    throw new HttpError(401, "관리자 로그인이 필요합니다.");
  }
  if (data.role !== "admin" || !Number.isFinite(data.exp) || data.exp < Date.now()) throw new HttpError(401, "관리자 로그인이 만료되었습니다. 다시 로그인해 주세요.");
  return data;
}
