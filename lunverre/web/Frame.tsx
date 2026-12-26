import { useEffect, useRef, useState } from 'react';
import { X, Minus, Maximize2, ChevronLeft, ChevronRight, Menu, Search, Bell, PanelLeft, Plus } from 'lucide-react';
import { GlassLayer } from '../../web/src/components/liquid-glass';
import { useApp } from './core';

const native = (window as any).chrome?.webview;
export function Controls() {
  const { t } = useApp();
  if (!native) return null;
  return (
    <div className="traffic">
      {[
        ['close', t('Закрыть', 'Close'), X],
        ['min', t('Свернуть', 'Minimize'), Minus],
        ['zoom', t('Развернуть или восстановить', 'Zoom or restore'), Maximize2],
      ].map(([op, title, I]: any) => (
        <button onClick={() => native.postMessage(op)} key={op} aria-label={title} title={title}>
          <I />
        </button>
      ))}
    </div>
  );
}
export function Bar({ tab, toggle, collapsed, setCollapsed }: any) {
  const { data, t, openSearch, label, go, glassReady, p } = useApp();
  const [can, set] = useState([false, false]);
  useEffect(() => {
    const nav = (window as any).navigation;
    const update = () => set([!!nav?.canGoBack, !!nav?.canGoForward]);
    update();
    nav?.addEventListener('currententrychange', update);
    return () => nav?.removeEventListener('currententrychange', update);
  }, []);
  return (
    <header>
      <Controls />
      <button className="hamburger" title={t('Меню', 'Menu')} onClick={() => toggle(true)}>
        <Menu />
      </button>
      <button className="sidebar-mode" aria-label={t('Боковая панель', 'Sidebar')} onClick={() => setCollapsed(!collapsed)}>
        <PanelLeft />
      </button>
      <div className="arrows">
        <button disabled={!can[0]} aria-label={t('Назад', 'Back')} onClick={() => history.back()}>
          <ChevronLeft />
        </button>
        <button disabled={!can[1]} aria-label={t('Вперёд', 'Forward')} onClick={() => history.forward()}>
          <ChevronRight />
        </button>
      </div>
      <span>{label(tab)}</span>
      <button className="quicksearch" onClick={openSearch}>
        {glassReady && p.motion && <GlassLayer backdrop="header" tint={0.08} swell={false} blur={3} />}
        <Search />
        <span>{t('Поиск', 'Search')}</span>
        <kbd>Ctrl K</kbd>
      </button>
      <button title={t('Добавить запись', 'New entry')} aria-label={t('Создать', 'Create')} onClick={() => go('catalog', 'new=1')}>
        <Plus />
      </button>
      <button aria-label={label('notifications')} onClick={() => go('notifications')}>
        <Bell />
        {data.unread > 0 && <em>{data.unread}</em>}
      </button>
    </header>
  );
}

// Static curves, with a single compositor transform for pointer motion.
const ribbons = Array.from({ length: 3 }, (_, k) =>
  Array.from({ length: 104 }, (_, i) => {
    const f = i / 103,
      a = 320 - 120 * k + Math.sin(f * Math.PI * 1.35 + k) * 112,
      b = 60 + 100 * k + 165 * f,
      c = 200 + 35 * k - 130 * Math.sin(f * 2.35);
    return (
      '<path d="M-40 ' +
      a +
      ' C230 ' +
      (a - 190) +
      ' 420 ' +
      (b + 190) +
      ' 645 ' +
      b +
      ' S970 ' +
      (c - 55) +
      ' 1280 ' +
      (c + 45 * f) +
      '" opacity="' +
      (0.09 + 0.35 * Math.sin(Math.PI * f) ** 4) +
      '" stroke-width="' +
      (0.5 + f * 0.75) +
      '"/>'
    );
  }).join('')
).join('');
const silk =
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 360" preserveAspectRatio="none" fill="none" stroke="url(#thread)"><defs><linearGradient id="thread"><stop stop-color="white" stop-opacity=".02"/><stop offset=".38" stop-color="#aaa" stop-opacity=".43"/><stop offset=".59" stop-color="#fff"/><stop offset=".76" stop-color="#555"/><stop offset=".95" stop-color="white"/></linearGradient></defs>' +
      ribbons +
      '</svg>'
  );
export function Wave() {
  const { p } = useApp();
  const target = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const node = target.current;
    if (!node || !p.motion || !p.glass || !p.background || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let frame = 0,
      x = 0,
      y = 0;
    function follow(e: PointerEvent) {
      if (document.hidden) return;
      x = (e.clientX / window.innerWidth - 0.5) * 11;
      y = (e.clientY / window.innerHeight - 0.5) * 11;
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          node!.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0)';
        });
    }
    window.addEventListener('pointermove', follow, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', follow);
      node.style.transform = '';
    };
  }, [p.motion, p.glass, p.background]);
  return <img src={silk} ref={target} alt="" draggable={false} className="wave" />;
}
