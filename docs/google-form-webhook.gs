/**
 * 사후 설문(구글 폼) 제출 → 연구 플랫폼에 "사후 설문·디브리핑 완료" 알림
 *
 * 설치 방법은 docs/SURVEY_WEBHOOK.md 를 보세요. 요약:
 *  1) 구글 폼 편집 화면 → ⋮ → 스크립트 편집기 → 이 파일 내용을 붙여넣고 저장
 *  2) 프로젝트 설정(톱니바퀴) → 스크립트 속성에 아래 두 값 추가
 *       WEBHOOK_URL    = https://study1-chat-prototype.vercel.app/api/survey-webhook
 *       WEBHOOK_SECRET = Vercel 환경변수 SURVEY_WEBHOOK_SECRET 와 같은 값
 *  3) 함수 목록에서 installTrigger 를 한 번 실행 (권한 허용)
 *  4) (선택) 이미 제출된 응답을 반영하려면 sendAllExistingResponses 를 한 번 실행
 */

// 참가자 코드를 받는 문항 제목에 들어 있는 글자. 제목이 다르면 바꾸세요.
var CODE_QUESTION_KEYWORD = '코드';

function installTrigger() {
  var form = FormApp.getActiveForm();
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'onSurveySubmit') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('onSurveySubmit').forForm(form).onFormSubmit().create();
  Logger.log('설치 완료: 이제 폼이 제출될 때마다 연구 플랫폼에 알립니다.');
}

function onSurveySubmit(e) {
  sendResponse_(e.response);
}

// 이미 제출된 응답을 모두 다시 보냅니다. 여러 번 실행해도 완료 시각은 처음 값이 유지됩니다.
function sendAllExistingResponses() {
  var responses = FormApp.getActiveForm().getResponses();
  var ok = 0, failed = 0;
  responses.forEach(function (response) {
    if (sendResponse_(response)) ok++; else failed++;
  });
  Logger.log('보낸 응답: ' + ok + '건, 실패(코드 없음 등): ' + failed + '건');
}

function findCode_(response) {
  var items = response.getItemResponses();
  var fallback = '';
  for (var i = 0; i < items.length; i++) {
    var title = items[i].getItem().getTitle() || '';
    var answer = String(items[i].getResponse() || '').trim();
    if (title.indexOf(CODE_QUESTION_KEYWORD) !== -1) return answer;
    if (!fallback && /^\d{8}$/.test(answer)) fallback = answer;
  }
  return fallback;
}

function sendResponse_(response) {
  var props = PropertiesService.getScriptProperties();
  var url = props.getProperty('WEBHOOK_URL');
  var secret = props.getProperty('WEBHOOK_SECRET');
  if (!url || !secret) throw new Error('스크립트 속성 WEBHOOK_URL, WEBHOOK_SECRET 을 먼저 설정하세요.');
  var payload = {
    secret: secret,
    code: findCode_(response),
    responseId: response.getId(),
    submittedAt: response.getTimestamp().toISOString(),
  };
  var result = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
  });
  var status = result.getResponseCode();
  if (status !== 200) Logger.log('알림 실패 (' + status + '): 코드 ' + payload.code + ' / ' + result.getContentText());
  return status === 200;
}
