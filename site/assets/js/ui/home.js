/**
 * home.js — 首页：光谱首屏、动态对照演示与内置案例。
 * 隐私、边界和模型说明仍收在「说明与隐私」弹层。
 */

import { el } from './dom.js';
import { navigate } from './nav.js';
import { openDialog } from './dialog.js';
import { CASES } from '../data/cases.js';
import { loadCase, hasRestorableContent, hasUserAuthoredContent } from '../state/store.js';

function startCase(caseId) {
  const apply = () => {
    loadCase(caseId);
    navigate('app');
  };
  if (!hasUserAuthoredContent()) {
    apply();
    return;
  }
  openDialog({
    title: '打开案例会覆盖上次内容',
    body: el('div', { class: 'stack' },
      el('p', { text: '这个浏览器里还留着上次的要求和草稿，打开示例会把它们替换掉。需要保留的话，请回工作台先导出报告。' }),
    ),
    actions: [
      { label: '取消', variant: 'quiet' },
      { label: '覆盖并打开', variant: 'primary', onClick: apply },
    ],
  });
}

function arrow() {
  return el('span', { class: 'btn-arrow', 'aria-hidden': 'true', text: '→' });
}

function previewRow(title, status, label, index) {
  return el('div', { class: `preview-row is-${status}`, style: { '--row-order': index } },
    el('span', { class: 'status-dot', 'aria-hidden': 'true' }),
    el('span', { class: 'preview-title', text: title }),
    el('span', { class: 'status-text', text: label }),
  );
}

function previewCard() {
  return el('aside', { class: 'preview-card', 'aria-label': '对照结果示例' },
    el('div', { class: 'preview-scan', 'aria-hidden': 'true' }),
    el('div', { class: 'preview-head' },
      el('div', { class: 'preview-heading' },
        el('span', { class: 'preview-app-icon', 'aria-hidden': 'true', text: '✓' }),
        el('div', {},
          el('div', { class: 'preview-head-title', text: '实验报告' }),
          el('div', { class: 'preview-head-meta', text: '10 条要求 · 刚刚对照' }),
        ),
      ),
      el('span', { class: 'preview-live' }, el('i', { 'aria-hidden': 'true' }), '本地对照'),
    ),
    el('div', { class: 'preview-rows' },
      previewRow('实验目的与原理', 'covered', '可能已覆盖', 0),
      previewRow('数据记录', 'covered', '缺「有效数字」', 1),
      previewRow('误差分析', 'missing', '暂未见', 2),
      previewRow('结论与展望', 'covered', '缺「展望」', 3),
      previewRow('字数 ≥ 1200 字', 'missing', '231 字', 4),
    ),
    el('div', { class: 'preview-foot' },
      el('span', { text: '每条判断都能回到原文' }),
      el('span', { class: 'preview-foot-note', text: '不代写 · 不打分' }),
    ),
  );
}

function previewStage() {
  return el('div', { class: 'preview-stage' },
    el('div', { class: 'requirement-float', 'aria-hidden': 'true' },
      el('div', { class: 'float-label' }, el('span', { text: '要求 04' }), el('span', { class: 'float-kind', text: '内容' })),
      el('strong', { text: '误差分析' }),
      el('p', { text: '“说明误差来源及影响”' }),
      el('span', { class: 'float-anchor' }),
    ),
    previewCard(),
    el('div', { class: 'match-float', 'aria-hidden': 'true' },
      el('span', { class: 'match-icon', text: '!' }),
      el('div', {},
        el('strong', { text: '发现 2 条可能缺项' }),
        el('span', { text: '点一条，定位要求原文' }),
      ),
    ),
  );
}

function caseList() {
  return el('div', { class: 'case-list' },
    CASES.map((item, index) => el('article', { class: 'case-card', style: { '--case-order': index } },
      el('span', { class: 'case-index', text: String(index + 1).padStart(2, '0') }),
      el('span', { class: 'case-tag', text: item.setting }),
      el('div', { class: 'case-body' },
        el('h3', { text: item.name }),
        el('p', { class: 'case-meta', text: item.tagline }),
      ),
      el('button', {
        type: 'button',
        class: 'btn case-open',
        on: { click: () => startCase(item.id) },
      }, '打开案例', arrow()),
    )),
  );
}

function flowStrip() {
  const steps = [
    ['01', '放入要求'],
    ['02', '放入作业'],
    ['03', '看缺什么'],
  ];
  return el('section', { class: 'flow-strip', 'aria-label': '使用流程' },
    steps.map(([number, label]) => el('div', { class: 'flow-step' },
      el('span', { class: 'flow-number', text: number }),
      el('strong', { text: label }),
    )),
    el('span', { class: 'flow-local', text: '全程在浏览器里完成' }),
  );
}

export function renderHome(root) {
  root.replaceChildren();
  const page = el('div', { class: 'page home-page' });

  page.appendChild(el('section', { class: 'home-hero' },
    el('div', { class: 'hero-spectrum', 'aria-hidden': 'true' },
      el('i', { class: 'spectrum-band cool' }),
      el('i', { class: 'spectrum-band warm' }),
      el('i', { class: 'spectrum-band light' }),
    ),
    el('div', { class: 'hero-copy' },
      el('p', { class: 'eyebrow', text: 'StudyHack 2026 · 交作业前检查' }),
      el('h1', { class: 'hero-title' },
        '交作业前，',
        el('br'),
        '把每一条要求',
        el('span', { class: 'hero-accent', text: '对一遍。' }),
      ),
      el('p', { class: 'hero-lead', text: '要求放进来，作业放进来。缺哪条，一眼看见。' }),
      el('div', { class: 'hero-actions' },
        el('button', {
          type: 'button',
          class: 'btn btn-primary btn-lg',
          on: { click: () => startCase('lab-report') },
        }, '加载示例', arrow()),
        el('button', {
          type: 'button',
          class: 'btn btn-lg btn-quiet hero-secondary',
          on: { click: () => navigate('app') },
        }, '粘贴我的作业', arrow()),
      ),
      el('p', { class: 'hero-notes', text: '本地运行 · 无需注册 / API Key · 不代写' }),
    ),
    previewStage(),
  ));

  if (hasRestorableContent()) {
    page.appendChild(el('div', { class: 'resume-banner' },
      el('span', { text: '上次的内容还留在这个浏览器里。' }),
      el('button', {
        type: 'button',
        class: 'btn btn-small btn-ghost',
        text: '继续上次',
        on: { click: () => navigate('app') },
      }),
    ));
  }

  page.appendChild(flowStrip());

  page.appendChild(el('section', { class: 'home-cases' },
    el('div', { class: 'section-heading' },
      el('div', {},
        el('p', { class: 'section-kicker', text: '从一个真实场景开始' }),
        el('h2', { text: '点开案例，直接看对照结果' }),
      ),
      el('span', { class: 'section-note', text: '内容均为虚构' }),
    ),
    caseList(),
  ));

  root.appendChild(page);
}
