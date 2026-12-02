/* 发行门禁的唯一决策点（纯函数，无 I/O）：release.mjs 消费，dev/tests 直接对拍。
   口径：检查项 PASS｜BLOCK｜UNVERIFIED；门禁 PASS｜PASS_WITH_LIMITATIONS｜BLOCKED。
   - BLOCK 或「不被允许的 UNVERIFIED」→ BLOCKED
   - 任何 UNVERIFIED（被允许）、WARN（暂定阈值未过）、provisional（暂定阈值通过但未经校准）、待签收 → PASS_WITH_LIMITATIONS
   - 其余 → PASS
   limitations 清单由同一份判定结果生成，Gate 与清单不会各说各话。 */

export function checkKind(c) {
  return /PowerPoint/.test(c.name)
    ? 'powerpoint'
    : /text contrast/.test(c.name)
      ? 'contrast'
      : /LibreOffice|visual fidelity/.test(c.name)
        ? 'libreoffice'
        : 'other';
}

export function decideGate({ checks, allow = new Set(), reviewCount = 0, signedOff = false }) {
  const blocks = checks.filter((c) => c.status === 'BLOCK');
  const unv = checks.filter((c) => c.status === 'UNVERIFIED');
  const disallowed = unv.filter((c) => {
    const k = checkKind(c);
    return !(k === 'powerpoint' || (k === 'libreoffice' && allow.has('libreoffice')) || (k === 'contrast' && allow.has('contrast')));
  });
  const warns = checks.filter((c) => c.warn);
  const provisional = checks.filter((c) => c.provisional && c.status === 'PASS');
  const needSignoff = reviewCount > 0 && !signedOff;
  const gate =
    blocks.length || disallowed.length
      ? 'BLOCKED'
      : unv.length || warns.length || provisional.length || needSignoff
        ? 'PASS_WITH_LIMITATIONS'
        : 'PASS';
  return { gate, blocks, unv, disallowed, warns, provisional, needSignoff };
}

/* 人工签收校验（纯函数）。签收必须覆盖完整页面集合与整稿序列；机器点名的页（attention_list）只是额外关注点，
   不决定哪些页可以免于审查。签收绑定本次渲染（design-report.json 内含逐页 PNG SHA-256）、报告与可编辑 PPTX 的 SHA-256：
   稿件、渲染或导出任一变化，原签收即失效。 */
export function validateSignoff(ev, { designSha, editableSha, pageIds }) {
  if (!ev || typeof ev !== 'object') return { ok: false, note: '签收文件不是 JSON 对象' };
  if (!ev.reviewer || !ev.date || ev.decision !== 'accept') return { ok: false, note: '签收缺 reviewer / date，或 decision 不是 accept' };
  if (ev.design_report_sha256 !== designSha) return { ok: false, note: '签收绑定的 design-report.json SHA-256 与本次不符（稿件或渲染已变化，须重新签收）' };
  if (ev.editable_pptx_sha256 !== editableSha) return { ok: false, note: '签收绑定的可编辑 PPTX SHA-256 与本次不符（须重新签收）' };
  const got = new Set((ev.pages_reviewed || []).map(String));
  const miss = pageIds.filter((id) => !got.has(String(id)));
  if (miss.length) return { ok: false, note: `签收未覆盖全部页面，缺: ${miss.join(',')}（机器点名页之外的页同样须审查）` };
  if (ev.sequence_reviewed !== true) return { ok: false, note: '签收缺 sequence_reviewed: true（整稿序列：节奏、转折、高潮、停顿、首尾回扣，须单独审查）' };
  return { ok: true, note: null };
}

if (process.argv[1] && import.meta.url === new URL(process.argv[1], 'file://').href) {
  /* CLI（对拍用）：node gate.mjs '<json {checks, allow[], reviewCount, signedOff}>' → {gate, needSignoff} */
  const i = JSON.parse(process.argv[2] ?? '{}');
  const r = decideGate({ ...i, allow: new Set(i.allow || []) });
  console.log(JSON.stringify({ gate: r.gate, needSignoff: r.needSignoff, warns: r.warns.length, provisional: r.provisional.length }));
}
