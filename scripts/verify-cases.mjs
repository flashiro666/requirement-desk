/**
 * verify-cases.mjs — 用 Node 直接跑三个内置案例，验证“漏项不会被写成已覆盖”。
 *
 * 这是不依赖浏览器的验收脚本；浏览器端另见 browser-check.mjs。
 * 运行：node scripts/verify-cases.mjs
 */

import { CASES } from '../site/assets/js/data/cases.js';
import { extractClauses } from '../site/assets/js/core/clause-extractor.js';
import { matchClauses } from '../site/assets/js/core/matcher.js';
import { splitParagraphs } from '../site/assets/js/core/text.js';

let failures = 0;

for (const testCase of CASES) {
  const extracted = extractClauses(testCase.requirement);
  const paragraphs = splitParagraphs(testCase.draft);
  const matched = matchClauses(extracted.clauses, paragraphs, {
    requirementText: testCase.requirement,
    draftText: testCase.draft,
  });
  const results = matched.results;
  const main = results.filter((result) => !result.selfCheck);
  const selfCheck = results.filter((result) => result.selfCheck);
  const count = (list, status) => list.filter((result) => result.status === status).length;

  console.log(`\n== ${testCase.name} ==`);
  console.log(`内容条款 ${main.length} 条：可能缺项 ${count(main, 'missing')} / 待确认 ${count(main, 'pending')} / 可能已覆盖 ${count(main, 'covered')}；另有提交前自查 ${selfCheck.length} 条`);
  // 内容条款的“待确认”必须是个别情况：一屏大半待确认等于没给结论。
  if (count(main, 'pending') > 2) {
    failures += 1;
    console.error(`  ✗ 内容条款里有 ${count(main, 'pending')} 条待确认，超过 2 条，结果读不出结论。`);
  }

  for (const expectation of testCase.expected || []) {
    const found = results.find((result) => result.title.includes(expectation.titleIncludes));
    if (!found) {
      failures += 1;
      console.error(`  ✗ 缺少条款“${expectation.titleIncludes}”`);
      continue;
    }
    if (found.status !== expectation.status) {
      failures += 1;
      console.error(`  ✗ “${found.title}”：期望 ${expectation.status}，实际 ${found.status}（${found.autoReason}）`);
      continue;
    }
    console.log(`  ✓ ${found.title} → ${found.status}`);
  }
}

// 硬约束回归：漏项案例里“误差分析”绝不能是 covered。
const lab = CASES.find((item) => item.id === 'lab-report');
const labExtracted = extractClauses(lab.requirement);
const labMatched = matchClauses(
  labExtracted.clauses,
  splitParagraphs(lab.draft),
  { requirementText: lab.requirement, draftText: lab.draft },
);
const errorClause = labMatched.results.find((result) => result.title.includes('误差分析'));
if (!errorClause || errorClause.status === 'covered') {
  failures += 1;
  console.error('\n✗ 硬约束失败：实验报告示例的“误差分析”不应被判为可能已覆盖。');
} else {
  console.log('\n✓ 硬约束：实验报告示例的“误差分析”没有被写成已覆盖。');
}

if (failures) {
  console.error(`\n${failures} 项案例验收失败。`);
  process.exit(1);
}
console.log('\n全部案例验收通过。');
