(() => {
  const host = document.createElement('div');
  host.id = 'neri-usage';
  host.style.cssText = 'flex:none;min-width:0;max-width:100%;overflow:hidden;container-type:inline-size;-webkit-app-region:no-drag';
  const root = host.attachShadow({mode:'open'});
  root.innerHTML = `<style>
    :host{color:inherit;font:inherit}
    details{margin:3px 8px;font-size:12px;line-height:1.5;font-variant-numeric:tabular-nums}
    summary,section{padding:5px 8px;border-radius:var(--radius-token-row,9px)}
    summary{display:flex;align-items:center;gap:7px;cursor:pointer;list-style:none}
    summary:hover,details[open]{background:color-mix(in srgb,currentColor 5%,transparent);border-radius:var(--radius-token-row,9px)}
    summary::after{content:"›";opacity:.6;font-size:15px;line-height:1}
    details[open] summary::after{transform:rotate(90deg)}
    span{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    section{overflow:auto;max-height:min(26vh,225px);overscroll-behavior:contain;user-select:text}
    div{display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap}
    small{display:block;opacity:.7;font-size:11px;overflow-wrap:anywhere}
    b{font-weight:500;overflow-wrap:anywhere}
    progress{display:block;width:100%;height:4px;margin:4px 0 6px;accent-color:var(--color-text-success,currentColor)}
    svg{flex:none}
    @container (width < 200px){summary b{display:none}}
  </style><details><summary aria-label="会话用量"><svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 13V9m5 4V3m5 10V6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg><span></span><b></b></summary><section></section></details>`;
  const details = root.querySelector('details');
  const section = root.querySelector('section');
  const number = n => n == null ? '—' : n.toLocaleString();
  const short = new Intl.NumberFormat('en',{notation:'compact',maximumFractionDigits:1});
  const formatTime = t => new Date(t).toLocaleString(undefined,{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
  let key, signature, blocked;
  function current() {
    const nav = document.querySelector('[data-app-shell-frame] #app-shell-sidebar nav.sidebar-navigation, [data-app-shell-frame] [data-app-shell-sidebar] nav.sidebar-navigation');
    if (!nav || nav.closest('[data-app-shell-sidebar-open="false"]') || nav.clientWidth < 150 || nav.clientHeight < 260 || nav.closest('[inert],[aria-hidden="true"]')) return;
    // Avoid repeated insert/remove cycles in hosts whose children cannot shrink.
    if (blocked?.nav === nav && blocked.width === nav.clientWidth && blocked.height === nav.clientHeight && blocked.count === nav.childElementCount) return;
    blocked = undefined;
    const layout = getComputedStyle(nav);
    if (layout.display !== 'flex' || layout.flexDirection !== 'column') return;
    const row = nav.querySelector('[data-app-action-sidebar-thread-active="true"][data-app-action-sidebar-thread-kind="local"]');
    const id = row?.getAttribute('data-app-action-sidebar-thread-id')?.match(/[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[a-f0-9]{4}-[a-f0-9]{12}/i)?.[0];
    if (id) return {nav,id};
  }
  const activeRow = new MutationObserver(check);
  function clear() {
    activeRow.disconnect();
    size.disconnect();
    host.remove();
    details.open = false;
    key = signature = undefined;
    section.replaceChildren();
  }
  function check() {
    const target = current();
    if (host.isConnected && (target?.id !== key || target?.nav !== host.parentElement)) clear();
    return target?.id;
  }
  const size = new ResizeObserver(() => {
    const nav = host.parentElement;
    if (!nav) return;
    if (nav.scrollHeight > nav.clientHeight+1) {
      if (details.open) details.open = false;
      else {
        clear();
        blocked = {nav,width:nav.clientWidth,height:nav.clientHeight,count:nav.childElementCount};
      }
    }
    check();
  });
  function show(id,data) {
    const target = current();
    if (!data || !target || target.id !== id) return clear();
    const next = JSON.stringify(data);
    if (signature === next && key === id && host.isConnected) return;
    signature = next;
    key = id;
    root.querySelector('span').textContent = data.total == null ? '会话用量' : short.format(data.total)+' tokens';
    const q = data.quotas[0];
    root.querySelector('summary').title = '会话用量快照 · '+(data.time ? formatTime(data.time) : '时间未知');
    const windowLabel = m => m%1440===0 ? m/1440+'天' : m%60===0 ? m/60+'h' : m+'分钟';
    root.querySelector('summary b').textContent = q ? windowLabel(q.minutes)+' 余 '+Math.floor(q.remaining)+'%' : '';
    const parts = [];
    function add(tag,text) {
      const el = document.createElement(tag);
      el.textContent = text;
      parts.push(el);
      return el;
    }
    function row(label,value) {
      const b = document.createElement('b');
      b.textContent = value;
      add('div',label).append(b);
    }
    row('会话累计',number(data.total));
    row('输入',number(data.input));
    row('其中缓存',number(data.cached)+(data.input && data.cached != null ? ' · '+Math.round(100*data.cached/data.input)+'%' : ''));
    row('输出',number(data.output));
    row('其中推理',number(data.reasoning));
    row('最近请求',number(data.last));
    row('上下文窗口',number(data.context));
    for (const limit of data.quotas) {
      const label = windowLabel(limit.minutes)+' 额度剩余';
      row(label,number(limit.remaining)+'%');
      const bar = add('progress','');
      bar.max = 100;
      bar.value = limit.remaining;
      bar.setAttribute('aria-label',label);
      if (limit.reset) add('small','重置 '+formatTime(limit.reset*1000));
    }
    add('small','会话快照 · '+(data.time ? formatTime(data.time) : '时间未知'));
    section.replaceChildren(...parts);
    if (host.parentElement !== target.nav) {
      target.nav.append(host);
      size.disconnect();
      size.observe(host);
      size.observe(target.nav);
      activeRow.observe(target.nav,{subtree:true,attributes:true,attributeFilter:[
        'data-app-action-sidebar-thread-active','data-app-action-sidebar-thread-id'
      ]});
    }
  }
  window.__neriUsage = {check,show,destroy(){ clear(); delete window.__neriUsage; }};
})();
