import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCodexBridge } from './bridge.mjs';
import { pluginEnabled } from './plugin-lifecycle.mjs';

export const defaultDataDir = () => process.env.CODEX_PRISM_DATA_DIR || join(homedir(), '.neri-desktop-theme');

function themeConfig(dataDir) {
  const path = join(dataDir, 'config.json');
  let saved = {};
  try { saved = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, '')) || {}; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }

  const bounded = (value, fallback, min, max) =>
    Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
  let config = {
    nativeStyle: saved.nativeStyle !== false,
    showUsage: saved.showUsage !== false,
    skinEnabled: saved.skinEnabled !== false,
    glassOpacity: bounded(saved.glassOpacity, .58, .2, .98),
    glassBlur: bounded(saved.glassBlur, 18, 0, 40),
    typingEffectsEnabled: saved.typingEffectsEnabled !== false,
  };
  return {
    getConfig: () => config,
    updateConfig(patch) {
      const next = {
        nativeStyle: typeof patch.nativeStyle === 'boolean' ? patch.nativeStyle : config.nativeStyle,
        showUsage: typeof patch.showUsage === 'boolean' ? patch.showUsage : config.showUsage,
        skinEnabled: typeof patch.skinEnabled === 'boolean' ? patch.skinEnabled : config.skinEnabled,
        glassOpacity: bounded(patch.glassOpacity, config.glassOpacity, .2, .98),
        glassBlur: bounded(patch.glassBlur, config.glassBlur, 0, 40),
        typingEffectsEnabled: typeof patch.typingEffectsEnabled === 'boolean' ? patch.typingEffectsEnabled : config.typingEffectsEnabled,
      };
      if (Object.keys(next).every(key => next[key] === config[key])) return;
      // Preserve legacy preferences and wallpaper references for users who revert to an older build.
      const updated = {...saved, ...next};
      const temp = path + '.' + process.pid + '.tmp';
      try {
        writeFileSync(temp, JSON.stringify(updated, null, 2));
        renameSync(temp, path);
      } finally { rmSync(temp, {force:true}); }
      saved = updated;
      config = next;
    },
  };
}

export async function createCodexServer({ dataDir = defaultDataDir(), debugPort = 9340, port = 0, connect = true } = {}) {
  if (connect && pluginEnabled(dataDir) === false) throw Error('音理主题插件已禁用，不能启动外观服务。');
  mkdirSync(dataDir, {recursive:true});
  const settings = themeConfig(dataDir);
  const bridge = createCodexBridge({settings, port:debugPort});
  const token = randomBytes(32).toString('hex');
  const expected = Buffer.from(token);
  const json = (res, value, code = 200) => {
    res.writeHead(code, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
    res.end(JSON.stringify(value));
  };
  const server = createServer(async (req,res) => {
    try {
      if (req.headers.host !== new URL(baseUrl).host) return json(res,{error:'Invalid host'},403);
      const pathname = new URL(req.url,baseUrl).pathname;
      const provided = Buffer.from(String(req.headers['x-prism-token'] || ''));
      if (provided.length !== expected.length || !timingSafeEqual(provided,expected)) return json(res,{error:'Unauthorized'},401);
      if (req.headers.origin && req.headers.origin !== baseUrl) return json(res,{error:'Origin forbidden'},403);
      if (req.method === 'GET' && pathname === '/api/state') {
        const config = settings.getConfig();
        return json(res,{pid:process.pid,skinEnabled:config.skinEnabled,config,effectiveConfig:config,host:bridge.getStatus()});
      }
      if (req.method !== 'POST' || !['/api/config','/api/restore','/api/panel','/api/stop'].includes(pathname)) {
        return json(res,{error:'Not found'},404);
      }
      if (pathname === '/api/config') {
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          if ((size += chunk.length) > 65536) return json(res,{error:'Request too large'},413);
          chunks.push(chunk);
        }
        const patch = JSON.parse(Buffer.concat(chunks).toString() || '{}');
        if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return json(res,{error:'Invalid settings'},400);
        settings.updateConfig(patch);
      } else if (pathname === '/api/restore') {
        settings.updateConfig({skinEnabled:false});
      } else if (pathname === '/api/panel') {
        if (connect) bridge.showPanel();
      } else if (pathname === '/api/stop') {
        json(res,{ok:true});
        setTimeout(() => void close(),30);
        return;
      }
      if (connect) void bridge.tick();
      json(res,{ok:true});
    } catch (error) {
      if (!res.headersSent) json(res,{error:error.message},400);
      else res.end();
    }
  });
  await new Promise((resolve,reject) => {server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
  const baseUrl = 'http://127.0.0.1:' + server.address().port;
  const infoPath = join(dataDir, 'codex-server.json');
  writeFileSync(infoPath,JSON.stringify({pid:process.pid,port:server.address().port,token,debugPort},null,2));
  if (connect) await bridge.start();
  const lifecycleTimer = connect ? setInterval(() => {
    if (pluginEnabled(dataDir) === false) void close();
  },750) : null;
  let closing;
  function close() {
    if (!closing) closing = (async () => {
      clearInterval(lifecycleTimer);
      await bridge.stop();
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      rmSync(infoPath,{force:true});
    })();
    return closing;
  }
  return {settings,bridge,server,baseUrl,token,close};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const instance = await createCodexServer({debugPort:Number(process.env.CODEX_PRISM_DEBUG_PORT || 9340)});
  console.log('Neri Desktop Theme service started.');
  if (process.argv.includes('--open')) instance.bridge.showPanel();
  process.once('SIGINT',() => void instance.close());
  process.once('SIGTERM',() => void instance.close());
}
