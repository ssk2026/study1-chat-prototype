import { login, requireAdmin } from "../lib/admin-auth.js";
import { createCodes, listErrors, listParticipants, participantRecords, setPlan, setSurvey, setWithdrawn } from "../lib/admin-data.js";
import { errorResponse, HttpError, json, readJson } from "../lib/http.js";
import { isPlan } from "../lib/plan.js";
import { codingRounds, codingScope, codingsForCodes, finalCodingsForCodes, listCoders, listLabels, roundReport, saveCoder, setCodingScope, setRoundMembers } from "../lib/coding.js";

const MAX_EXPORT = 500;

function codeList(value) {
  if (!Array.isArray(value) || !value.length) throw new HttpError(400, "참가자 코드를 하나 이상 선택해 주세요.");
  const codes = [...new Set(value.map((v) => String(v).trim()))];
  if (codes.some((c) => !/^\d{8}$/.test(c))) throw new HttpError(400, "참가자 코드는 숫자 8자리여야 합니다.");
  return codes;
}

// 관리자 API. 모든 요청은 POST { action, ... } 형식이며 login 외에는 관리자 토큰이 필요합니다.
export async function POST(request) {
  try {
    const body = await readJson(request);
    if (body.action === "login") return json(await login(body.password));

    requireAdmin(request);
    switch (body.action) {
      case "list":
        return json({ participants: await listParticipants(), generatedAt: new Date().toISOString() });
      case "detail": {
        const [record] = await participantRecords(codeList([body.code]));
        if (!record) throw new HttpError(404, "참가자 코드를 찾을 수 없습니다.");
        return json({ record });
      }
      case "export": {
        const codes = codeList(body.codes);
        if (codes.length > MAX_EXPORT) throw new HttpError(400, `한 번에 ${MAX_EXPORT}명까지 내려받을 수 있습니다.`);
        const [records, codings, labels, finalCodings, coders] = await Promise.all([participantRecords(codes), codingsForCodes(codes), listLabels(), finalCodingsForCodes(codes), listCoders()]);
        return json({ records, codings, labels, coders, finalCodings: finalCodings.rows, exportedAt: new Date().toISOString() });
      }
      case "setPlan": {
        if (!isPlan(body.plan)) throw new HttpError(400, "과제 배정 값이 올바르지 않습니다.");
        return json(await setPlan(codeList(body.codes), String(body.plan)));
      }
      case "setWithdrawn":
        // 선택한 참가자 참여 중단(withdrawn: true) · 재개(false)
        return json(await setWithdrawn(codeList(body.codes), body.withdrawn === true));
      case "errors":
        return json({ errors: await listErrors(Number(body.limit) || 300) });
      case "setSurvey": {
        const [code] = codeList([body.code]);
        await setSurvey(code, body.completed === true);
        return json({ saved: true });
      }
      case "coders":
        return json({ coders: await listCoders() });
      case "saveCoder":
        await saveCoder(body.coder ?? {});
        return json({ saved: true, coders: await listCoders() });
      case "codingRounds": {
        const [data, scope] = await Promise.all([codingRounds(), codingScope()]);
        return json({ ...data, scope });
      }
      case "setCodingScope":
        return json({ scope: await setCodingScope(body.scope) });
      case "setRoundMembers": {
        const result = await setRoundMembers(body.round, { add: body.add, remove: body.remove });
        return json({ ...result, ...(await codingRounds()) });
      }
      case "roundReport":
        return json(await roundReport(body.round));
      case "createCodes": {
        if (!isPlan(body.plan)) throw new HttpError(400, "과제 배정 값이 올바르지 않습니다.");
        return json({ codes: await createCodes(Number(body.count), String(body.plan)) });
      }
      default:
        throw new HttpError(400, "지원하지 않는 관리자 요청입니다.");
    }
  } catch (error) {
    return errorResponse(error);
  }
}
