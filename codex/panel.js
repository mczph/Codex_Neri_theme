(() => {
  if (window.__codexPrismPanel) return;
  let host, root, state, drag,pendingTimer;
  const actions=[],$=id=>root.getElementById(id);
  const switchMarkup=(id,text)=>`<label class="neri-switch"><input id="${id}" type="checkbox"><span class="neri-switch-track"></span><span>${text}</span></label>`;
  function send(action){
    const queued=actions.find(a=>a.type==='config');
    if(queued)Object.assign(queued.patch,action.patch);else actions.push(action);
    $('notice').className='neri-status-pill';$('notice').textContent='正在应用…';clearTimeout(pendingTimer);
    pendingTimer=setTimeout(()=>window.__codexPrismPanel?.error('连接暂时中断，等待后台恢复'),6500);
  }
  function ranges(){for(const id of ['opacity','blur']){const e=$(id),value=Number(e.value);e.style.setProperty('--val',((value-Number(e.min))/(Number(e.max)-Number(e.min))*100)+'%');$(id+'-value').textContent=id==='opacity'?Math.round(value*100)+'%':value+'px';}}
  function mount(){
    if(host?.isConnected)return;
    host=document.createElement('div');host.id='codex-prism-floating';host.hidden=true;root=host.attachShadow({mode:'open'});
    const style=document.createElement('style');style.textContent=`/* NERI_PANEL_CSS */`;root.append(style);
    const section=document.createElement('section');section.className='neri-panel';section.setAttribute('role','dialog');section.setAttribute('aria-label','音理主题设置');section.setAttribute('aria-modal','false');
    section.innerHTML=`<div class="neri-panel-ornament" aria-hidden="true"></div>
<header id="grip" class="neri-header"><div class="neri-header-left"><span class="neri-header-icon" aria-hidden="true"></span><div class="neri-title-group"><h2 class="neri-title">Neri</h2><span class="neri-subtitle">主题设置</span></div><span id="notice" class="neri-status-pill" role="status">正在连接…</span></div><div class="neri-header-actions"><button id="power" class="neri-btn neri-btn-ghost neri-btn-danger">关闭主题</button><button id="close" class="neri-btn neri-btn-icon neri-btn-ghost" aria-label="关闭主题设置">✕</button></div></header>
<div class="scroll neri-body"><section class="neri-card">
  <div class="neri-row neri-row-between">${switchMarkup('native','保留原生外观')}${switchMarkup('usage','会话用量')}</div>
  <div class="neri-divider"></div>
  <div class="neri-row">
    <label class="neri-slider-field"><span class="neri-field-label">不透明度</span><input id="opacity" class="neri-range" aria-label="玻璃不透明度" type="range" min="0.2" max="0.98" step="0.01"><output id="opacity-value" class="neri-value-chip"></output></label>
    <label class="neri-slider-field"><span class="neri-field-label">模糊度</span><input id="blur" class="neri-range" aria-label="界面背景模糊" type="range" min="0" max="40" step="1"><output id="blur-value" class="neri-value-chip"></output></label>
  </div>
  <div class="neri-divider"></div>
  <div class="neri-row neri-row-between">${switchMarkup('typingeffects','文字与光标特效')}<button id="restore" class="neri-btn neri-btn-ghost">恢复原界面</button></div>
</section></div>
<footer class="neri-footer"><span>拖动标题栏移动 · 右下角调整大小</span><span><kbd class="neri-kbd">Esc</kbd> 关闭 · <kbd class="neri-kbd">Ctrl+Alt+W</kbd> 再次打开</span></footer>`;
    root.append(section);document.body.append(host);
    $('close').onclick = close;
    $('power').onclick = () => send({type:'config',patch:{skinEnabled:!state?.enabled}});
    $('restore').onclick = () => send({type:'config',patch:{skinEnabled:false}});
    for (const [id,key] of [['opacity','glassOpacity'],['blur','glassBlur']]) {
      const input = $(id);
      input.oninput = ranges;
      input.onchange = () => send({type:'config',patch:{[key]:Number(input.value)}});
    }
    $('native').onchange = () => send({type:'config',patch:{nativeStyle:$('native').checked}});
    $('usage').onchange = () => send({type:'config',patch:{showUsage:$('usage').checked}});
    $('typingeffects').onchange = () => send({type:'config',patch:{typingEffectsEnabled:$('typingeffects').checked}});
    $('grip').onpointerdown=e=>{if(e.target.closest('button')||e.button!==0)return;const r=host.getBoundingClientRect();drag={x:e.clientX,y:e.clientY,left:r.left,top:r.top};$('grip').setPointerCapture(e.pointerId);};
    $('grip').onpointermove=e=>{if(!drag)return;host.style.left=Math.max(8,Math.min(innerWidth-host.offsetWidth-8,drag.left+e.clientX-drag.x))+'px';host.style.top=Math.max(8,Math.min(innerHeight-host.offsetHeight-8,drag.top+e.clientY-drag.y))+'px';host.style.right='auto';};
    $('grip').onpointerup=$('grip').onpointercancel=()=>{drag=null;};
  }
  function close(){if(host)host.hidden=true;window.__codexPrism?.syncPanelButton();}
  function clamp(){if(!host||host.hidden)return;const r=host.getBoundingClientRect();if(r.right>innerWidth||r.bottom>innerHeight){host.style.left=Math.max(8,Math.min(r.left,innerWidth-r.width-8))+'px';host.style.top=Math.max(8,Math.min(r.top,innerHeight-r.height-8))+'px';host.style.right='auto';}}
  window.addEventListener('resize',clamp);
  window.__codexPrismPanel = {
    get isOpen(){return Boolean(host&&!host.hidden);},
    toggle(){
      mount();
      if (!host.hidden) return close();
      host.hidden = false;
      actions.push({type:'panel'});
      window.__codexPrism?.syncPanelButton();
      if (state) $('native').focus();
      clamp();
    },
    close,
    update(next){
      mount();
      clearTimeout(pendingTimer);
      state = next;
      const config = next.config;
      for (const [id,key] of [['opacity','glassOpacity'],['blur','glassBlur']]) {
        if (root.activeElement !== $(id)) $(id).value = config[key];
      }
      $('native').checked = config.nativeStyle === true;
      $('usage').checked = config.showUsage !== false;
      for (const id of ['opacity','blur','typingeffects']) $(id).disabled = $('native').checked;
      $('typingeffects').checked = config.typingEffectsEnabled !== false;
      ranges();
      $('power').textContent = next.enabled ? '关闭主题' : '启用主题';
      $('notice').className = 'neri-status-pill';
      $('notice').textContent = next.enabled ? '已应用' : '主题已关闭';
      $('notice').title = $('notice').textContent;
    },error(message){clearTimeout(pendingTimer);mount();$('notice').className='neri-status-pill error';$('notice').textContent=message;$('notice').title=message;},drain(){return actions.splice(0);},destroy(){clearTimeout(pendingTimer);host?.remove();window.removeEventListener('resize',clamp);delete window.__codexPrismPanel;}
  };
})();
