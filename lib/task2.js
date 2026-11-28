export const TASK2_CHOICES = new Set(["man", "woman"]);

export const TASK2_POSITION_LABELS = Object.freeze({
  man: "남자 A의 입장이 더 설득력 있다",
  woman: "여자 B의 입장이 더 설득력 있다",
});

// AI는 참가자 초기 선택의 반대 입장을 맡습니다.
export function counterPosition(choice) {
  if (!TASK2_CHOICES.has(choice)) throw new TypeError("과제 2 초기 선택은 man 또는 woman이어야 합니다.");
  return choice === "man" ? "woman" : "man";
}

const AI_REASONS = Object.freeze({
  man: "반려견을 믿을 만한 가족이나 돌봄 서비스에 맡길 수 있다면, 이번에는 활동과 장소의 선택 폭을 넓히고 두 사람만의 시간을 보내자는 의견이 더 설득력 있다고 생각합니다.",
  woman: "반려견도 가족의 일원이며, 반려견과 동행하면서도 두 사람이 함께 즐길 수 있는 여행을 계획할 수 있으므로 여자 B의 의견이 더 설득력 있다고 생각합니다.",
});

export function aiReason(position) {
  return AI_REASONS[position];
}

// 토론 시작 때 화면에 보이는 AI의 첫 메시지(고정 문구). 서버는 이 문장을 대화 기록의 첫 AI 발화로 모델에 넘깁니다.
// src/task2/app.js 의 openingParagraphs()와 같은 문장이어야 합니다 (tests/task2.test.js 에서 확인).
export function task2OpeningText(initialChoice) {
  const aiPosition = counterPosition(initialChoice);
  const person = (position) => (position === "man" ? "남자 A" : "여자 B");
  return [
    `참가자님은 ${person(initialChoice)}의 입장이 더 설득력 있다고 보셨네요. 저는 생각이 조금 다릅니다. ${aiReason(aiPosition)}`,
    `${person(initialChoice)}의 입장을 고르신 가장 큰 이유는 무엇인가요? 그 이유를 들어 보고 두 사람이 어떻게 결정하면 좋을지도 함께 이야기해 보고 싶습니다.`,
  ];
}
