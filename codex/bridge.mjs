import { usageReader } from './usage.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CdpSession, listCdpTargets } from '../sidecars/prism_studio/cdp-bridge.mjs';
import { effortSliderScript } from './effort-slider/bundle.mjs';
import { frameScript } from './frame.mjs';
import { chatMenuIconsScript } from './chat-menu-icons.mjs';
import { quotaIconScript } from './quota-icon.mjs';
import { collectTinyFishCards, syncTinyFishCards } from './tinyfish-card.mjs';

export const script = readFileSync(new URL('./inject.js', import.meta.url), 'utf8').replace('/* NERI_THEME_CSS */', readFileSync(new URL('./neri-theme.css', import.meta.url), 'utf8')).replace('/* NERI_QUOTA_SCRIPT */',quotaIconScript).replace('/* NERI_FRAME_SCRIPT */',frameScript).replace('/* NERI_CHAT_MENU_ICONS */',chatMenuIconsScript);
// 本地素材统一前缀；随插件移动，不依赖用户的临时素材目录。
const neriAssetBase = appFileUrl(fileURLToPath(new URL('../assets/neri-chatgpt-ui-assets/', import.meta.url)));
const neriOverlayMode = process.env.CODEX_PRISM_NERI_OVERLAY_MODE === 'screen' ? 'screen' : 'transparent';
const effectsScript=process.env.NERI_TYPING_EFFECTS==='0'?'':readFileSync(new URL('./typing-effects/effects.js',import.meta.url),'utf8');
export const panelScript = readFileSync(new URL('./panel.js', import.meta.url), 'utf8').replace('/* NERI_PANEL_CSS */',readFileSync(new URL('./neri-panel.css',import.meta.url),'utf8'));
export const usageScript = readFileSync(new URL('./usage.js', import.meta.url),'utf8');
// Keep all upstream decoration, effects and menu observers out of native mode.
export const nativeScript = panelScript + `;(() => {
  function key(e) {
    if (e.ctrlKey && e.altKey && e.code === 'KeyW') {
      e.preventDefault();
      window.__codexPrismPanel.toggle();
    } else if (e.key === 'Escape' && window.__codexPrismPanel.isOpen) {
      e.preventDefault();
      window.__codexPrismPanel.close();
    }
  }
  window.addEventListener('keydown',key,true);
  function escape(e) {
    if (e.key === 'Escape' && window.__codexPrismPanel.isOpen) key(e);
  }
  window.addEventListener('keyup',escape,true);
  window.__codexPrism = {
    themeOnly:true, nativeStyle:true, syncPanelButton(){}, apply(){},
    drain:()=>[],
    destroy(){
      window.removeEventListener('keydown',key,true);
      window.removeEventListener('keyup',escape,true);
      window.__codexPrismPanel?.destroy();
      delete window.__codexPrism;
    }
  };
})();`;
const bootstrapScript = [effortSliderScript, panelScript, script].join(';\n');
export function appFileUrl(path) {
  return 'app://fs/@fs/' + path.replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/');
}
export function selectCodexTargets(targets) {
  return targets.filter(t => t.type === 'page' && t.webSocketDebuggerUrl &&
    /^app:\/\/-\/(?:index\.html)?(?:[?#].*)?$/.test(t.url) &&
    !/avatar-overlay|detached-window|picture-in-picture/i.test(new URL(t.url).searchParams.get('initialRoute') || ''));
}

export function createCodexBridge({ settings, port = 9340 }) {
  const sessions = new Map();
  const cleanup = 'window.__neriUsage?.destroy();window.__codexEffortSlider?.destroy();window.__codexPrism?.destroy()';
  let timer, running, stopped = false, openRequested = false, discoverAt = 0;
  let lastStatus = { connected: false, windows: 0, port, error: '等待 Codex 调试端口' };

  async function discover() {
    const targets = selectCodexTargets(await listCdpTargets(port));
    const urls = new Set(targets.map(target => target.webSocketDebuggerUrl));
    for (const [url, entry] of sessions) {
      if (!urls.has(url) || entry.session.closed) {
        entry.session.close();
        sessions.delete(url);
      }
    }
    for (const url of urls) {
      if (!sessions.has(url)) {
        try { sessions.set(url, {session:await CdpSession.connect(url, 1000)}); }
        catch { /* Window may have closed between discovery and connection. */ }
      }
    }
    discoverAt = Date.now() + 5000;
  }

  async function apply(entry, config) {
    const payload = {enabled:config.skinEnabled, config, neriAssetBase, neriOverlayMode};
    const typing = Boolean(!config.nativeStyle && effectsScript && config.skinEnabled && config.typingEffectsEnabled);
    const code = `window.__codexPrism.apply(${JSON.stringify(payload)});
` +
      (typing ? `if(!window.__codexTypingEffects){${effectsScript}}` : 'window.__codexTypingEffects?.dispose();');
    await entry.session.evaluate(code);
    entry.config = config;
  }

  async function sync(entry, open) {
    const session = entry.session;
    // The steady-state check drains user actions without rescanning the shell or rebuilding its styles.
    let state = await session.evaluate(`window.__codexPrism?.themeOnly && window.__codexPrismPanel && window.__neriUsage && (window.__codexPrism.nativeStyle || window.__codexEffortSlider)
      ? {nativeStyle:!!window.__codexPrism.nativeStyle,id:window.__neriUsage.check(),mounted:!!document.getElementById('neri-usage'),actions:[...window.__codexPrism.drain(),...window.__codexPrismPanel.drain()],open:window.__codexPrismPanel.isOpen,
         cards:document.documentElement.hasAttribute('data-codex-prism') ? ${collectTinyFishCards} : []}
      : null`);
    if (!state) {
      if (!await session.evaluate(`Boolean(document.querySelector('[data-app-shell-frame]'))`)) return false;
      state = {actions:[],open:false};
    }
    const refreshPanel = open || state.actions.length > 0;
    for (const action of state.actions) {
      if (action.type === 'config') settings.updateConfig(action.patch || {});
      else if (action === 'disable') settings.updateConfig({skinEnabled:false});
      else if (action === 'toggle') settings.updateConfig({skinEnabled:!settings.getConfig().skinEnabled});
    }
    const config = settings.getConfig();
    const nativeStyle = !config.skinEnabled || config.nativeStyle;
    if (state.nativeStyle !== nativeStyle) {
      const renderer = nativeStyle ? nativeScript : bootstrapScript;
      await session.evaluate([cleanup,renderer,usageScript].join(';\n'));
      entry.config = entry.panelConfig = undefined;
      entry.read = usageReader();
      open ||= state.open;
      state.open = false;
      state.id = await session.evaluate('window.__neriUsage.check()');
    }
    if (config.skinEnabled && config.showUsage && state.id) {
      entry.read ??= usageReader();
      const snapshot = await entry.read(state.id);
      if (entry.snapshot !== snapshot || entry.thread !== state.id || (snapshot && !state.mounted)) {
        await session.evaluate(`window.__neriUsage.show(${JSON.stringify(state.id)},${JSON.stringify(snapshot)})`);
      }
      entry.snapshot = snapshot;
      entry.thread = state.id;
    } else if (state.mounted) {
      await session.evaluate('window.__neriUsage.show(null,null)');
    }
    if (entry.config !== config) await apply(entry, config);
    if (config.skinEnabled && (state.cards?.length || entry.hadTinyFishCards)) {
      await syncTinyFishCards(session, port, state.cards || []);
    }
    entry.hadTinyFishCards = Boolean(config.skinEnabled && state.cards?.length);
    if (open && !state.open) {
      await session.evaluate('window.__codexPrismPanel.toggle()');
      state.open = true;
    }
    if (state.open && (refreshPanel || entry.panelConfig !== config)) {
      await session.evaluate(`window.__codexPrismPanel.update(${JSON.stringify({enabled:config.skinEnabled,config})})`);
      entry.panelConfig = config;
    }
    return true;
  }

  async function run() {
    let windows = 0, error = '';
    try {
      if (Date.now() >= discoverAt) await discover();
      for (const [url, entry] of sessions) {
        try {
          if (await sync(entry, openRequested)) {
            windows++;
            openRequested = false;
          }
        } catch (err) {
          error = err.message;
          if (entry.session.closed) {
            sessions.delete(url);
            discoverAt = 0;
          } else {
            await entry.session.evaluate(`window.__codexPrismPanel?.error(${JSON.stringify('同步失败：' + error)})`).catch(() => {});
          }
        }
      }
      if (!windows && !error) error = '调试端口可用，但未找到 Codex 主窗口';
    } catch (err) {
      error = '等待已配置调试端口的 Codex 主窗口：' + err.message;
      discoverAt = Date.now() + 5000;
    }
    lastStatus = {connected:windows > 0, windows, port, error};
  }

  function tick() {
    if (!running && !stopped) running = run().finally(() => {running = undefined;});
    return running;
  }

  return {
    getStatus: () => lastStatus,
    async start() {
      await tick();
      if (!stopped) timer = setInterval(() => void tick(), 1500);
    },
    tick,
    showPanel() { openRequested = true; },
    async stop() {
      stopped = true;
      clearInterval(timer);
      await running;
      await Promise.allSettled([...sessions.values()].map(async ({session}) => {
        try { if (!session.closed) await session.evaluate(cleanup); }
        finally { session.close(); }
      }));
      sessions.clear();
    },
  };
}
