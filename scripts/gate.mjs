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

if (process.argv[1] && import.meta.url === new URL(process.argv[1], 'file://').href) {
  /* CLI（对拍用）：node gate.mjs '<json {checks, allow[], reviewCount, signedOff}>' → {gate, needSignoff} */
  const i = JSON.parse(process.argv[2] ?? '{}');
  const r = decideGate({ ...i, allow: new Set(i.allow || []) });
  console.log(JSON.stringify({ gate: r.gate, needSignoff: r.needSignoff, warns: r.warns.length, provisional: r.provisional.length }));
}
