import { INQUIRY_LABEL } from "../lib/agreement.js";
import { issueToken, readToken } from "../lib/admin-auth.js";
import {
  addCoding,
  agreementSummary,
  clearConsensusDecision,
  codingParticipants,
  compareForCode,
  consensusForCode,
  conversationForCoder,
  deleteCoding,
  findActiveCoder,
  listLabels,
  myCodings,
  pooledTotals,
  taskFilter,
  saveConsensusDecision,
  saveConsensusNote,
  codingScope,
  finalsForViewer,
  resetCodings,
  saveLabel,
  setComplete,
  updateCoding,
  waitingForOthers,
} from "../lib/coding.js";
import { withErrorLog } from "../lib/error-log.js";
import { errorResponse, HttpError, json, readJson } from "../lib/http.js";

// 코딩 페이지 API. 모든 요청은 POST { action, ... }.
// 코더 토큰은 자기 코딩만 읽고 쓸 수 있습니다. 관리자 토큰은 비교·요약·기준표만 쓸 수 있습니다.
function viewerFrom(request) {
  const token = readToken(request);
  if (token?.role === "coder" && token.coderId) return { role: "coder", coderId: String(token.coderId) };
  if (token?.role === "admin") return { role: "admin" };
  throw new HttpError(401, "코더 번호로 다시 들어와 주세요.");
}

async function requireCoder(request) {
  const viewer = viewerFrom(request);
  if (viewer.role !== "coder") throw new HttpError(403, "코더 번호로 들어와야 코딩할 수 있습니다.");
  // 관리자가 코더를 비활성화하면 이미 받은 토큰도 바로 막습니다.
  if (!(await findActiveCoder(viewer.coderId))) throw new HttpError(401, "사용할 수 없는 코더 번호입니다. 관리자에게 문의해 주세요.");
  return viewer;
}

async function handle(request) {
  try {
    const body = await readJson(request);
    switch (body.action) {
      case "login": {
        const coder = await findActiveCoder(String(body.coderId ?? "").trim());
        if (!coder) {
          await new Promise((resolve) => setTimeout(resolve, process.env.NODE_ENV === "test" ? 0 : 600));
          throw new HttpError(401, "등록되지 않은 코더 번호입니다.");
        }
        return json({ ...issueToken({ role: "coder", coderId: coder.id }), coder });
      }
      case "labels":
        viewerFrom(request);
        {
          const [labels, scope] = await Promise.all([listLabels(), codingScope()]);
          // inquiryLabel: '의견 탐색/질문' 표시를 붙일 수 있는 범주
          return json({ labels, scope, inquiryLabel: INQUIRY_LABEL });
        }
      case "saveLabel": {
        const viewer = viewerFrom(request);
        if (viewer.role === "coder") await requireCoder(request);
        const id = await saveLabel(body.label ?? {}, viewer.role === "coder" ? `coder:${viewer.coderId}` : "admin");
        return json({ saved: true, id, labels: await listLabels() });
      }
      case "participants": {
        const viewer = viewerFrom(request);
        if (viewer.role === "coder") await requireCoder(request);
        return json({ participants: await codingParticipants(viewer.role === "coder" ? viewer.coderId : null) });
      }
      case "conversation": {
        const { coderId } = await requireCoder(request);
        return json({ ...(await conversationForCoder(coderId, String(body.code ?? ""))), labels: await listLabels() });
      }
      case "addCoding": {
        const { coderId } = await requireCoder(request);
        return json({ coding: await addCoding(coderId, body) });
      }
      case "updateCoding": {
        const { coderId } = await requireCoder(request);
        await updateCoding(coderId, body);
        return json({ saved: true });
      }
      case "deleteCoding": {
        const { coderId } = await requireCoder(request);
        await deleteCoding(coderId, body.id);
        return json({ deleted: true });
      }
      case "myCodings": {
        const { coderId } = await requireCoder(request);
        return json({ codings: await myCodings(coderId), labels: await listLabels() });
      }
      case "resetCodings": {
        const { coderId } = await requireCoder(request);
        return json(await resetCodings(coderId, String(body.code ?? "")));
      }
      case "setComplete": {
        const { coderId } = await requireCoder(request);
        await setComplete(coderId, String(body.code ?? ""), body.completed === true);
        return json({ saved: true });
      }
      case "compare": {
        const viewer = viewerFrom(request);
        if (viewer.role === "coder") await requireCoder(request);
        return json(await compareForCode(String(body.code ?? ""), viewer, taskFilter(body.task)));
      }
      case "finals": {
        const viewer = viewerFrom(request);
        if (viewer.role === "coder") await requireCoder(request);
        return json(await finalsForViewer(viewer));
      }
      case "consensus": {
        const viewer = viewerFrom(request);
        if (viewer.role === "coder") await requireCoder(request);
        return json(await consensusForCode(String(body.code ?? ""), viewer));
      }
      case "saveConsensusNote": {
        const { coderId } = await requireCoder(request);
        await saveConsensusNote(coderId, String(body.code ?? ""), body.messageId, body.rationale);
        return json({ saved: true });
      }
      case "saveConsensusDecision": {
        const { coderId } = await requireCoder(request);
        const view = await saveConsensusDecision(coderId, String(body.code ?? ""), body.messageId, { labels: body.labels, counts: body.counts, inquiryOnly: body.inquiryOnly, rationale: body.rationale });
        return json({ saved: true, ...view });
      }
      case "clearConsensusDecision": {
        const { coderId } = await requireCoder(request);
        const view = await clearConsensusDecision(coderId, String(body.code ?? ""), body.messageId);
        return json({ saved: true, ...view });
      }
      case "summary": {
        const viewer = viewerFrom(request);
        if (viewer.role === "coder") await requireCoder(request);
        const task = taskFilter(body.task);
        const [results, waiting] = await Promise.all([agreementSummary(viewer, task), waitingForOthers(viewer)]);
        return json({ task, results, totals: pooledTotals(results), waiting });
      }
      default:
        throw new HttpError(400, "지원하지 않는 요청입니다.");
    }
  } catch (error) {
    return errorResponse(error);
  }
}

export const POST = withErrorLog("coder", handle);
