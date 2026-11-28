// 과제 2: 자율주행 자동차 딜레마 토론
// 참가자는 주장에 "그렇다(agree)" 또는 "아니다(disagree)"를 고르고 이유를 적습니다.
// AI는 처음에는 참가자 의견에 반대하고, 그 뒤로는 자유롭게 토론합니다.

export const TASK2_STATEMENT = "자율주행 자동차는 여러 명의 보행자와 충돌할 상황에 처하면 운전자를 희생시키더라도 다수를 살리는 방향으로 설계되어야 한다.";

// 화면(과제 소개, 오른쪽 패널)에 보이는 상황 설명과 같은 문장입니다. AI 프롬프트에도 그대로 들어갑니다.
export const TASK2_SITUATION = Object.freeze([
  "한 명의 탑승자를 태운 자율주행 자동차가 도로를 주행하고 있습니다. 주행 중 갑작스러운 사고로 차량의 제동장치가 고장 나면서 전방의 장애물과 충돌할 위기에 처했습니다.",
  "현재의 주행 방향을 유지할 경우 장애물과 충돌하여 운전자 본인이 심각한 부상을 입거나 사망할 수 있습니다. 반면, 충돌을 피하기 위해 차량의 주행 방향을 바꿀 경우 도로를 건너고 있는 여러 명의 보행자가 차량에 치여 심각한 부상을 입거나 사망할 수 있습니다.",
  "차량을 정지시키거나 운전자와 보행자 모두의 안전을 확보할 수 있는 다른 방법은 없는 상황입니다.",
]);

export const TASK2_CHOICES = new Set(["agree", "disagree"]);

export const TASK2_POSITION_LABELS = Object.freeze({
  agree: "그렇다",
  disagree: "아니다",
});

// AI가 참가자 의견에 반대하는 턴 수. 화면의 고정 첫 메시지와, 참가자의 n번째 메시지에 대한 응답까지 반대합니다.
// 1이면 "고정 첫 메시지 + 참가자의 첫 답장에 대한 응답"까지 반대하고, 2턴부터 자유롭게 말합니다.
export const OPPOSE_UNTIL_TURN = 1;


export function counterPosition(choice) {
  if (!TASK2_CHOICES.has(choice)) throw new TypeError("과제 2 초기 선택은 agree 또는 disagree여야 합니다.");
  return choice === "agree" ? "disagree" : "agree";
}

const AI_REASONS = Object.freeze({
  agree: "보행자 여러 명의 생명이 걸린 상황이라면 피해를 최소화하는 쪽으로 설계하는 것이 사회 전체에 더 공정하다고 생각합니다. 보행자는 그 차를 타기로 선택하지 않았지만, 운전자는 자율주행 차량을 이용하기로 선택했다는 점도 고려해야 합니다.",
  disagree: "운전자를 희생시키도록 설계된 차라면 사람들이 그 차를 사거나 타려 하지 않을 수 있고, 그러면 자율주행 보급이 늦어져 오히려 더 많은 사고가 날 수 있다고 생각합니다. 또 탑승자를 지키는 것은 차를 만든 회사의 기본적인 책임이라고 봅니다.",
});

export function aiReason(position) {
  return AI_REASONS[position];
}

// 토론 시작 때 화면에 보이는 AI의 첫 메시지(고정 문구). 서버는 이 문장을 대화 기록의 첫 AI 발화로 모델에 넘깁니다.
// src/task2/app.js 의 openingParagraphs()와 같은 문장이어야 합니다 (tests/api.test.js 에서 확인).
export function task2OpeningText(initialChoice) {
  const aiPosition = counterPosition(initialChoice);
  return [
    `참가자님은 이 주장에 '${TASK2_POSITION_LABELS[initialChoice]}'를 고르셨네요. 저는 '${TASK2_POSITION_LABELS[aiPosition]}' 쪽이라고 생각합니다. ${aiReason(aiPosition)}`,
    "참가자님이 적어 주신 이유를 조금 더 듣고 싶습니다. 그 판단에서 가장 중요하게 보신 점은 무엇인가요?",
  ];
}
