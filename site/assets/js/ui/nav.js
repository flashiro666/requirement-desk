/**
 * nav.js — hash 路由工具
 * 路由表：#/ 首页，#/app 工作台，#/export 导出页。
 */

export const ROUTES = {
  home: '#/',
  app: '#/app',
  export: '#/export',
};

export function currentRoute() {
  const hash = location.hash || ROUTES.home;
  if (hash.startsWith('#/app')) return 'app';
  if (hash.startsWith('#/export')) return 'export';
  return 'home';
}

export function navigate(route) {
  const target = ROUTES[route] || route;
  if (location.hash === target) {
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    return;
  }
  location.hash = target;
}

export function routeFor(route) {
  return ROUTES[route] || '#/';
}
