import { open, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const valid = n => Number.isSafeInteger(n) && n >= 0 ? n : null;

function quota(q) {
  if (!Number.isFinite(q?.used_percent) || !valid(q.window_minutes)) return null;
  return { minutes: q.window_minutes, remaining: Math.max(0, Math.min(100, 100-q.used_percent)), reset: valid(q.resets_at) };
}

// Never pass a raw event, message, file name or account identifier to the renderer.
export function parseUsage(tail) {
  for (const line of tail.split('\n').reverse()) {
    if (!line.includes('token_count')) continue;
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    const p = event?.payload;
    if (event?.type !== 'event_msg' || p?.type !== 'token_count') continue;
    const total = p.info?.total_token_usage;
    if (!total) continue;
    const limits = p.rate_limits;
    return {
      time: valid(Date.parse(event.timestamp)), total: valid(total.total_tokens),
      input: valid(total.input_tokens), cached: valid(total.cached_input_tokens),
      output: valid(total.output_tokens), reasoning: valid(total.reasoning_output_tokens),
      last: valid(p.info.last_token_usage?.total_tokens), context: valid(p.info.model_context_window),
      quotas: [quota(limits?.primary),quota(limits?.secondary)].filter(Boolean)
    };
  }
  return null;
}

export function usageReader(home = process.env.CODEX_HOME || join(homedir(), '.codex')) {
  let path, key, stamp, snapshot;
  return async id => {
    if (typeof id !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id)) return null;
    try {
      if (key !== id) {
        // Local rollout paths use the creation date encoded in the UUIDv7.
        const date = new Date(parseInt(id.replaceAll('-','').slice(0,12),16));
        const dir = join(home,'sessions',String(date.getFullYear()),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0'));
        const name = (await readdir(dir)).find(n => n.startsWith('rollout-') && n.endsWith('-'+id+'.jsonl'));
        if (!name) return null;
        path = join(dir,name);
        key = id;
        stamp = undefined;
        snapshot = null;
      }
      const {size,mtimeMs} = await stat(path);
      const version = size + ':' + mtimeMs;
      if (stamp !== version) {
        const file = await open(path,'r');
        try {
          const length = Math.min(size, 512*1024);
          const {buffer,bytesRead} = await file.read(Buffer.alloc(length),0,length,size-length);
          snapshot = parseUsage(buffer.toString('utf8',0,bytesRead));
          stamp = version;
        } finally { await file.close(); }
      }
      return snapshot;
    } catch { return null; }
  };
}
