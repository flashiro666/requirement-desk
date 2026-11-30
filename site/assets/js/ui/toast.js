/**
 * toast.js — 轻提示（不阻挡操作）
 */

import { el } from './dom.js';

let root = null;

// 同时最多显示 2 条：连续核对时不会堆满屏幕、挡住导出预览。
const MAX_VISIBLE = 2;

function getRoot() {
  if (!root) root = document.getElementById('toast-root');
  return root;
}

export function showToast(message, tone = 'info', duration = 3600) {
  const container = getRoot();
  if (!container) return;
  // 同一句话短时间内重复出现（连续勾选/保存）只保留最新一条
  for (const existing of [...container.children]) {
    if (existing.textContent === String(message)) existing.remove();
  }
  while (container.children.length >= MAX_VISIBLE) {
    container.firstElementChild.remove();
  }
  const node = el('div', { class: `toast is-${tone}`, text: String(message) });
  container.appendChild(node);
  requestAnimationFrame(() => node.classList.add('is-visible'));
  const remove = () => {
    node.classList.remove('is-visible');
    setTimeout(() => node.remove(), 220);
  };
  setTimeout(remove, Math.max(1200, duration));
  node.addEventListener('click', remove);
}
