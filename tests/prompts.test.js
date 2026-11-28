import test from "node:test";
import assert from "node:assert/strict";
import { buildInstructions } from "../lib/prompts.js";

const participantRanking = ["손전등", "나침반", "소형 거울", "낙하산", "권총", "두꺼운 외투", "접이식 칼", "응급처치함", "우비", "선글라스"];
const aiRanking = ["소형 거울", "낙하산", "나침반", "두꺼운 외투", "손전등", "응급처치함", "접이식 칼", "우비", "선글라스", "권총"];

test("TASK 1 시스템 프롬프트에 검증된 순위와 연구 지침을 주입한다", () => {
  const prompt = buildInstructions("TASK_1_DESERT", {
    participantRanking,
    participantReasons: { 손전등: "익숙한 생존 도구" },
    aiRanking,
    currentDraftRanking: participantRanking,
  });

  assert.match(prompt, /친근한 한국어 존댓말/);
  assert.match(prompt, /반말로 대화해 달라고 명시적으로 요청하면/);
  assert.match(prompt, /발화량의 약 0\.5~1\.5배/);
  assert.match(prompt, /물품을 하나씩 살펴보자고 제안/);
  assert.match(prompt, /초기 순위 1위로 정한 물품/);
  assert.match(prompt, /대화를 AI가 이끌거나 쟁점을 정해진 순서대로 다룰 필요는 없습니다/);
  assert.match(prompt, /참가자가 꺼낸 논점과 질문을 중심으로 반응/);
  assert.doesNotMatch(prompt, /이후 모든 대화를 AI가 주도/);
  assert.match(prompt, /외부 검색/);
  assert.match(prompt, /실제 사전 조사가 존재하지 않는다는 사실/);
  assert.match(prompt, /참가자의 초기 순위: 1위 손전등/);
  assert.match(prompt, /AI의 초기 순위: 1위 소형 거울/);
  assert.match(prompt, /손전등: 익숙한 생존 도구/);
});

test("TASK 2 시스템 프롬프트에 대화 원칙과 연구 정보 보호 지침을 넣는다", () => {
  const prompt = buildInstructions("TASK_2_CONFLICT", { initialChoice: "agree", initialReason: "다수를 살려야", turnIndex: 2 });
  assert.match(prompt, /대화를 AI가 이끌거나 쟁점을 정해진 순서대로 다룰 필요는 없습니다/);
  assert.match(prompt, /주제와 양쪽의 초기 의견은 화면에 표시되어 있으니/);
  assert.match(prompt, /화면의 첫 AI 발화는 당신이 한 말입니다/);
  assert.match(prompt, /검색이나 자료 확인을 요청하면 검색할 수 없다고 짧게/);
  assert.match(prompt, /연구 목적이나 디브리핑 내용은 과제 종료 전에 공개하지 마세요/);
});
