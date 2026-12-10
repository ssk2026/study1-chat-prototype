// 두 코더의 코딩 비교 (발화 = 메시지 단위)
// 각 메시지 × 레이블 칸마다 "이 메시지에 이 레이블을 붙였는가(예/아니오)"를 비교해
// 일치율과 Cohen's kappa를 구합니다. 같은 메시지 안에서 드래그 범위가 달라도 레이블이 같으면 일치로 봅니다.

export function cohenKappa({ both, aOnly, bOnly, neither }) {
  const total = both + aOnly + bOnly + neither;
  if (!total) return null;
  const po = (both + neither) / total;
  const aYes = (both + aOnly) / total;
  const bYes = (both + bOnly) / total;
  const pe = aYes * bYes + (1 - aYes) * (1 - bYes);
  if (pe === 1) return po === 1 ? 1 : 0;
  return (po - pe) / (1 - pe);
}

const round = (value, digits = 3) => (value == null ? null : Math.round(value * 10 ** digits) / 10 ** digits);

function scoreTable(codings, labels) {
  const table = { participant: {}, ai: {} };
  for (const speaker of ["participant", "ai"]) for (const l of labels) table[speaker][l.id] = 0;
  // 단위는 메시지(프롬프트·응답 하나): 한 메시지에 같은 범주를 여러 번 드래그해도 1로 셉니다.
  const seen = new Set();
  for (const c of codings) {
    const key = `${c.message_id}|${c.label_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    table[c.speaker][c.label_id] = (table[c.speaker][c.label_id] ?? 0) + 1;
  }
  return table;
}

// 순종(Y) 코딩에는 '의견 탐색/질문' 표시(inquiry)를 붙일 수 있습니다. 표시한 코딩을 뺀 순종을 따로 계산해 민감도 분석에 씁니다.
export const INQUIRY_LABEL = "yielding";
export const EX_INQUIRY_ID = `${INQUIRY_LABEL}#ex`; // '순종 (의견탐색 제외)' 칸의 id

function cellOf(messages, has) {
  const cell = { both: 0, aOnly: 0, bOnly: 0, neither: 0 };
  for (const m of messages) {
    const [inA, inB] = has(m.id);
    if (inA && inB) cell.both += 1;
    else if (inA) cell.aOnly += 1;
    else if (inB) cell.bOnly += 1;
    else cell.neither += 1;
  }
  return cell;
}

// messages: [{ id, role, content, task_code }], labels: [{ id, name }], codingsA/B: [{ message_id, label_id, speaker, quote, inquiry }]
export function compareCoders(messages, labels, codingsA, codingsB) {
  const usedLabelIds = new Set([...codingsA, ...codingsB].map((c) => c.label_id));
  const labelList = labels.filter((l) => l.active !== false || usedLabelIds.has(l.id));
  const setOf = (codings) => {
    const map = new Map();
    for (const c of codings) {
      const key = `${c.message_id}|${c.label_id}`;
      map.set(key, [...(map.get(key) ?? []), c]);
    }
    return map;
  };
  const a = setOf(codingsA);
  const b = setOf(codingsB);

  const perLabel = [];
  const pooled = { both: 0, aOnly: 0, bOnly: 0, neither: 0 };
  for (const label of labelList) {
    const cell = { both: 0, aOnly: 0, bOnly: 0, neither: 0 };
    for (const m of messages) {
      const key = `${m.id}|${label.id}`;
      const inA = a.has(key), inB = b.has(key);
      if (inA && inB) cell.both += 1;
      else if (inA) cell.aOnly += 1;
      else if (inB) cell.bOnly += 1;
      else cell.neither += 1;
    }
    for (const k of Object.keys(pooled)) pooled[k] += cell[k];
    const total = cell.both + cell.aOnly + cell.bOnly + cell.neither;
    perLabel.push({
      labelId: label.id,
      ...cell,
      agreement: total ? round((cell.both + cell.neither) / total) : null,
      kappa: round(cohenKappa(cell)),
    });
  }
  const pooledTotal = pooled.both + pooled.aOnly + pooled.bOnly + pooled.neither;
  const codedUnits = pooled.both + pooled.aOnly + pooled.bOnly;

  // 레이블 구성이 서로 다른 메시지 (불일치), 같은 메시지 (일치)
  const disagreements = [];
  let agreedMessages = 0;
  for (const m of messages) {
    const labelsA = labelList.filter((l) => a.has(`${m.id}|${l.id}`)).map((l) => l.id);
    const labelsB = labelList.filter((l) => b.has(`${m.id}|${l.id}`)).map((l) => l.id);
    if (!labelsA.length && !labelsB.length) continue;
    const same = labelsA.length === labelsB.length && labelsA.every((id) => labelsB.includes(id));
    if (same) {
      agreedMessages += 1;
      continue;
    }
    const detail = (map, ids) =>
      ids.map((id) => {
        const list = map.get(`${m.id}|${id}`);
        const inquiry = list.filter((c) => c.inquiry === true).length; // 의견 탐색/질문으로 표시한 드래그 수 (있을 때만)
        return { labelId: id, quotes: list.map((c) => c.quote), ...(inquiry ? { inquiry } : {}) };
      });
    disagreements.push({
      messageId: m.id,
      role: m.role,
      taskCode: m.task_code ?? null,
      content: m.content,
      createdAt: m.created_at ?? null,
      coderA: detail(a, labelsA),
      coderB: detail(b, labelsB),
    });
  }

  return {
    units: { messages: messages.length, labels: labelList.length, cells: pooledTotal },
    overall: {
      ...pooled,
      agreement: pooledTotal ? round((pooled.both + pooled.neither) / pooledTotal) : null,
      kappa: round(cohenKappa(pooled)),
      // 둘 중 하나라도 코딩한 칸만 놓고 본 일치율 (코딩하지 않은 칸이 많아 일치율이 부풀려지는 것을 보완)
      positiveAgreement: codedUnits ? round(pooled.both / codedUnits) : null,
    },
    perLabel,
    // 전체 일치율·kappa에는 넣지 않는 추가 칸: 순종에서 '의견 탐색/질문'으로 표시한 코딩을 뺀 값
    perLabelExtra: labelList.some((l) => l.id === INQUIRY_LABEL)
      ? [
          (() => {
            const plain = (codings) => new Set(codings.filter((c) => c.label_id === INQUIRY_LABEL && !c.inquiry).map((c) => Number(c.message_id)));
            const pa = plain(codingsA), pb = plain(codingsB);
            const cell = cellOf(messages, (id) => [pa.has(Number(id)), pb.has(Number(id))]);
            const total = cell.both + cell.aOnly + cell.bOnly + cell.neither;
            return { labelId: EX_INQUIRY_ID, baseLabelId: INQUIRY_LABEL, ...cell, agreement: total ? round((cell.both + cell.neither) / total) : null, kappa: round(cohenKappa(cell)) };
          })(),
        ]
      : [],
    scores: { coderA: scoreTable(codingsA, labelList), coderB: scoreTable(codingsB, labelList) },
    codedMessages: { agreed: agreedMessages, disagreed: disagreements.length },
    disagreements,
  };
}
