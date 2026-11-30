/**
 * main.js — 入口
 */

import { initApp } from './app.js';

function boot() {
  try {
    initApp();
  } catch (error) {
    const view = document.getElementById('view');
    if (view) {
      view.innerHTML = '';
      const box = document.createElement('div');
      box.className = 'page';
      box.innerHTML = '<div class="empty-state"><h3>页面没能启动</h3><p>可能是浏览器版本太旧，或脚本加载被拦截。请刷新重试；如果仍然不行，换一个较新的 Chrome / Edge / Safari。</p></div>';
      view.appendChild(box);
    }
    // 控制台保留具体错误，方便排查；页面不显示堆栈。
    console.error('[要求对照台] 启动失败', error);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
