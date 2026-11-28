// 참가자 코드별 과제 배정(순서·단일 과제)을 다룹니다.
// task_plan 값: "1-2"(과제 1 → 과제 2), "2-1"(과제 2 → 과제 1), "1"(과제 1만), "2"(과제 2만)

export const TASK1 = "TASK_1_DESERT";
export const TASK2 = "TASK_2_CONFLICT";

export const PLANS = Object.freeze({
  "1-2": [TASK1, TASK2],
  "2-1": [TASK2, TASK1],
  1: [TASK1],
  2: [TASK2],
});
export const PLAN_LABELS = Object.freeze({ "1-2": "과제 1 → 과제 2", "2-1": "과제 2 → 과제 1", 1: "과제 1만", 2: "과제 2만" });
export const DEFAULT_PLAN = "1-2";

export function isPlan(value) {
  return Object.hasOwn(PLANS, String(value));
}

export function planTasks(plan) {
  return PLANS[isPlan(plan) ? String(plan) : DEFAULT_PLAN];
}

// participant_codes 행에서 과제별 완료 여부를 읽습니다.
export function completedTasks(codeRow) {
  const done = new Set();
  if (codeRow?.status === "task_completed") done.add(TASK1);
  if (codeRow?.task2_status === "task_completed") done.add(TASK2);
  return done;
}

// 다음에 해야 할 과제. 모두 마쳤으면 null.
export function nextTask(codeRow) {
  const done = completedTasks(codeRow);
  return planTasks(codeRow?.task_plan).find((task) => !done.has(task)) ?? null;
}

// 이 과제를 지금 시작(또는 이어서 진행)할 수 있는지. 안 되면 이유를 돌려줍니다.
export function startBlocker(codeRow, task) {
  const tasks = planTasks(codeRow?.task_plan);
  if (!tasks.includes(task)) return "not_assigned";
  const done = completedTasks(codeRow);
  if (done.has(task)) return null; // 이미 마친 과제는 완료 화면을 보여줄 수 있게 허용
  const before = tasks.slice(0, tasks.indexOf(task));
  if (before.some((t) => !done.has(t))) return "previous_not_done";
  return null;
}

export function taskPath(task) {
  return task === TASK2 ? "/task2" : "/";
}
