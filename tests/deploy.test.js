import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";

// Vercel Hobby 요금제는 배포당 서버 함수를 12개까지만 허용합니다. 넘으면 배포가 실패합니다.
test("deploy: api/ 서버 함수는 12개 이하", async () => {
  const files = (await readdir(new URL("../api/", import.meta.url))).filter((f) => f.endsWith(".js"));
  assert.ok(files.length <= 12, `api/*.js 가 ${files.length}개입니다: ${files.join(", ")}`);
});

// Vercel은 package.json 의 "build" 스크립트를 자동 실행하고 public/ 폴더를 찾다가 실패합니다.
test("deploy: package.json 에 build 스크립트가 없다", async () => {
  const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.scripts?.build, undefined);
});
