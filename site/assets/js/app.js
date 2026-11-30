/**
 * app.js — 路由与应用壳
 *
 * 三条路由：首页 / 工作台 / 导出预览。使用 hash，静态托管无需服务器重写。
 */

import { renderHome } from './ui/home.js';
import { renderWorkbench } from './ui/workbench.js';
import { renderExportView } from './ui/export-view.js';
import { openAboutDialog, openModelDialog } from './ui/dialogs.js';
import { showToast } from './ui/toast.js';
import { currentRoute, navigate, ROUTES } from './ui/nav.js';
import { getState, restoreState, subscribe, persistNow } from './state/store.js';

const renderers = {
  home: renderHome,
  app: renderWorkbench,
  export: renderExportView,
};

function updateNav(route) {
  document.querySelectorAll('[data-nav]').forEach((link) => {
    const isActive = link.dataset.nav === route;
    link.classList.toggle('is-active', isActive);
    if (isActive) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
}

function renderRoute() {
  const view = document.getElementById('view');
  if (!view) return;
  const route = currentRoute();
  updateNav(route);
  const renderer = renderers[route] || renderers.home;
  renderer(view);
}

function renderCurrentIfApp() {
  if (currentRoute() !== 'app') return;
  const view = document.getElementById('view');
  if (view) renderWorkbench(view);
}

let persistWarningShown = false;

export function initApp() {
  restoreState();

  window.addEventListener('requirement-desk:persist-error', () => {
    if (persistWarningShown) return;
    persistWarningShown = true;
    showToast('浏览器本地存储已满，当前修改可能没有保存。建议先导出报告，再清理其他标签页的数据。', 'warning', 8000);
  });

  window.addEventListener('requirement-desk:review-reset', () => {
    showToast('这条已更新，之前的「我已核对」已取消，请重新确认。', 'info', 4000);
  });

  // 关闭/切走时补一次保存，避免 debounce 还没落盘
  window.addEventListener('pagehide', () => persistNow());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') persistNow();
  });

  document.getElementById('btn-about')?.addEventListener('click', () => openAboutDialog());
  document.getElementById('btn-model')?.addEventListener('click', () => openModelDialog());

  document.querySelectorAll('[data-nav]').forEach((link) => {
    link.addEventListener('click', (event) => {
      const route = link.dataset.nav;
      if (!ROUTES[route]) return;
      event.preventDefault();
      navigate(route);
    });
  });

  window.addEventListener('hashchange', () => {
    // 换页时清掉上一页的轻提示，避免导出页/首页被残留 toast 挡住。
    const toastRoot = document.getElementById('toast-root');
    if (toastRoot) toastRoot.replaceChildren();
    renderRoute();
    window.scrollTo(0, 0);
  });

  // 状态变化时，工作台自己刷新；首页/导出页保持静态，避免打断阅读。
  subscribe(renderCurrentIfApp);

  if (!window.location.hash) {
    try {
      window.history.replaceState(null, '', '#/');
    } catch {
      window.location.hash = '#/';
    }
  }

  const state = getState();
  if (state.requirementText && state.draftText && !state.results.length) {
    showToast('已恢复上次保存的内容。点「开始对照」继续。', 'info');
  }

  renderRoute();
}

export { renderRoute };
