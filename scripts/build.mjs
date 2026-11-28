// src/ 의 원본(page.html + styles.css + app.js)을 합쳐 dist/ 정적 페이지를 만듭니다.
// 사용법: node scripts/build.mjs          → dist/ 갱신
//        node scripts/build.mjs --check  → dist/ 가 src/ 와 일치하는지만 확인 (불일치 시 실패)
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const PAGES = [
  { src: "src/task1", out: "dist/index.html" },
  { src: "src/task2", out: "dist/task2.html" },
  { src: "src/admin", out: "dist/admin.html" },
  { src: "src/coding", out: "dist/coding.html" },
];
const COPIES = [
  { src: "src/shared/research-api.js", out: "dist/research-api.js" },
  { src: "src/vendor/xlsx.mini.min.js", out: "dist/vendor/xlsx.mini.min.js" },
];
const BANNER = "<!-- 이 파일은 scripts/build.mjs 가 src/ 에서 생성합니다. 직접 수정하지 말고 src/ 를 수정한 뒤 npm run build:dist 를 실행하세요. -->\n";

async function renderPage({ src }) {
  const dir = join(root, src);
  const template = await readFile(join(dir, "page.html"), "utf8");
  let html = template;
  for (const match of template.matchAll(/<!-- @inline:([\w.-]+) -->/g)) {
    const content = (await readFile(join(dir, match[1]), "utf8")).replace(/\n$/, "");
    if (content.includes("</script") && match[1].endsWith(".js")) throw new Error(`${src}/${match[1]} 안에 </script 문자열이 있어 인라인할 수 없습니다.`);
    html = html.replace(match[0], () => content);
  }
  return html.replace(/^<!doctype html>\n/i, (doctype) => doctype + BANNER);
}

const check = process.argv.includes("--check");
const outputs = [];
for (const page of PAGES) outputs.push({ out: page.out, content: await renderPage(page) });
for (const copy of COPIES) outputs.push({ out: copy.out, content: await readFile(join(root, copy.src), "utf8") });

let stale = [];
for (const { out, content } of outputs) {
  const target = join(root, out);
  if (check) {
    const current = await readFile(target, "utf8").catch(() => null);
    if (current !== content) stale.push(out);
  } else {
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content);
  }
}
if (check && stale.length) {
  console.error(`dist/ 가 src/ 와 다릅니다: ${stale.join(", ")}\nnpm run build:dist 를 실행하세요.`);
  process.exit(1);
}
console.log(check ? "dist/ 가 src/ 와 일치합니다." : `빌드 완료: ${outputs.map((o) => o.out).join(", ")}`);
