// 사막 과제 대화 시작 때 화면에 보이는 AI의 첫 인사(고정 문구)를 평문으로 만듭니다.
// src/task1/app.js 의 beginCollaboration() 인사와 같은 문장이어야 합니다 (tests/history.test.js 에서 확인).
export function task1GreetingText(participantRanking, aiRanking) {
  return [
    `안녕하세요! 저도 실제 조사 결과는 모릅니다. 제 초기 순위의 상위 3개는 1위 ${aiRanking[0]}, 2위 ${aiRanking[1]}, 3위 ${aiRanking[2]}입니다.`,
    `물품을 하나씩 살펴보겠습니다. 먼저 참가자께서 1위로 정한 ${participantRanking[0]}에 대해 이야기해 볼까요?`,
  ].join("\n");
}
