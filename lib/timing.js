// 과제 1·2 공통 제한시간(초). 시간이 끝나도 입력은 막지 않고 안내만 합니다.
// 화면 쪽 같은 값: src/task1/app.js, src/task2/app.js 의 INITIAL_SECONDS / DISCUSSION_SECONDS
export const INITIAL_SECONDS = 5 * 60;
// AI와의 대화는 참가자가 첫 메시지를 보낸 시각부터 15분입니다.
// 이 시간이 지나면 최소 대화 횟수(10턴)를 채우지 않아도 최종 제출할 수 있습니다.
export const DISCUSSION_SECONDS = 15 * 60;
// 브라우저와 서버의 시계 차이를 감안한 여유(초)
export const CLOCK_TOLERANCE_SECONDS = 5;
