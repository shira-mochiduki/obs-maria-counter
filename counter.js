/**
 * counter.js — YouTube subscriber counter logic
 * Usage: index.html?key=AIzaSyBmAhBdvit0QCAqEgtFSgalJ7AcAhkwQug&id=UCxxxxxx&refresh=60&debug=1
 *        or index.html?key=AIzaSyBmAhBdvit0QCAqEgtFSgalJ7AcAhkwQug&handle=@maria_amunea
 */
(function(){
  const params = new URLSearchParams(location.search);
  const API_KEY      = (params.get('key') || 'AIzaSyBmAhBdvit0QCAqEgtFSgalJ7AcAhkwQug').trim();
  const CHANNEL_ID   = (params.get('id')  || 'UCCtRWnIUz1LRp-TI5gaw6gw').trim();
  const HANDLE_INPUT = (params.get('handle') || '').trim();
  const LABEL        = params.get('label')  || 'チャンネル登録者数';
  const REFRESH_SEC  = Math.max(10, Number(params.get('refresh') || 60)); // 最短10秒
  const DEBUG_MODE   = params.get('debug') === '1';

  const $label = document.getElementById('label');
  const $count = document.getElementById('count');
  const $debug = document.getElementById('debug');
  const $msg   = document.getElementById('badgeMsg');
  const $center = document.getElementById('centerMsg');
  const $centerPill = document.getElementById('centerMsgPill');
  if ($label) $label.textContent = LABEL;

  function showDebug(msg){ if(!DEBUG_MODE) return; $debug.classList.add('show'); $debug.textContent = String(msg); }
  function showMsg(msg, type='error'){ $msg.className = 'badgeMsg show ' + (type==='ok'?'ok':'error'); $msg.textContent = String(msg); }
  function showCenter(msg){ $center.style.display='flex'; $centerPill.textContent = String(msg); }
  function hideCenter(){ $center.style.display='none'; }

  // ===== Validation Helpers =====
  function isChannelId(v){ return typeof v === 'string' && /^UC[0-9A-Za-z_-]{20,}$/.test(v); }
  function normalizeHandle(h){ return String(h||'').trim().replace(/^\\s*@?/, '@'); }
  function isLikelyValidApiKey(k){ return typeof k === 'string' && k !== '' && k !== 'YOUR_API_KEY_HERE' && /[A-Za-z0-9_\\-]{20,}/.test(k); }
  function maskKey(k){ if(!k) return ''; return k.slice(0,6)+'•••'+k.slice(-4); }

  // ===== Tiny Unit Tests (no network). Run with ?debug=1 =====
  (function runUnitTests(){
    const results = [];
    function assert(name, cond){ results.push(`${cond ? '✔' : '✖'} ${name}`); }
    assert('isChannelId valid - provided UC id', isChannelId('UCCtRWnIUz1LRp-TI5gaw6gw'));
    assert('isChannelId valid - typical length', isChannelId('UCabcdefghijklmnopqrstuv'));
    assert('isChannelId invalid prefix', !isChannelId('UAabcdef'));
    assert('normalizeHandle adds @', normalizeHandle('foo') === '@foo');
    assert('normalizeHandle keeps @', normalizeHandle('@bar') === '@bar');
    // added tests
    assert('API key validator rejects placeholder', !isLikelyValidApiKey('YOUR_API_KEY_HERE'));
    assert('API key validator accepts tokenish', isLikelyValidApiKey('AIzaSyA_fake_fake_fake_tokenish123'));
    assert('normalizeHandle trims spaces', normalizeHandle('  @baz  ') === '@baz');
    if(DEBUG_MODE) showDebug(results.join('\\n'));
  })();

  // ===== Robust fetch that exposes YouTube error body =====
  async function fetchJSON(url){
    const res = await fetch(url, { cache:'no-store' });
    const txt = await res.text();
    let body = null; try{ body = txt ? JSON.parse(txt) : null; }catch(_){ /* ignore */ }
    if(!res.ok){
      const errMsg = body && body.error && body.error.message ? body.error.message : (txt || `${res.status} ${res.statusText}`);
      const code   = body && body.error && body.error.code ? body.error.code : res.status;
      let hint='';
      if(String(code)==='400') hint='（URLのパラメータ/キー/part等を確認）';
      if(String(code)==='403'){
        if(/referer|referrer|notAllowed/i.test(errMsg)) hint='（APIキーがHTTPリファラー制限→OBSローカルではRefererが付かず拒否。制限を一時解除 or 別キーで検証）';
        else hint='（割当超過・API無効・キーの権限/制限を確認）';
      }
      throw new Error(`${code} ${errMsg} ${hint}`.trim());
    }
    return body;
  }

  // ===== Resolve channel by handle with fallback search =====
  async function resolveChannelIdByHandle(handle){
    const clean = normalizeHandle(handle).replace(/^@/, '');
    const url = `https://www.googleapis.com/youtube/v3/channels?part=id&forHandle=${encodeURIComponent(clean)}&key=${encodeURIComponent(API_KEY)}`;
    try{
      const data = await fetchJSON(url);
      if(data.items && data.items[0] && data.items[0].id){
        return { id: data.items[0].id, method: 'forHandle' };
      }
      throw new Error('empty items');
    }catch(e){
      // Fallback: search
      const q1 = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=channel&maxResults=5&q=${encodeURIComponent('@'+clean)}&key=${encodeURIComponent(API_KEY)}`;
      const q2 = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=channel&maxResults=5&q=${encodeURIComponent(clean)}&key=${encodeURIComponent(API_KEY)}`;
      const trySearch = async (u, tag) => {
        const d = await fetchJSON(u);
        if(d.items && d.items[0] && d.items[0].snippet && d.items[0].snippet.channelId){
          return { id: d.items[0].snippet.channelId, method: `search(${tag})` };
        }
        return null;
      };
      const s1 = await trySearch(q1, '@'); if(s1) return s1;
      const s2 = await trySearch(q2, 'plain'); if(s2) return s2;
      throw new Error(`handle not found for @${clean}`);
    }
  }

  // ===== Subscriber stats =====
  function buildStatsUrl(activeChannelId){
    const base = 'https://www.googleapis.com/youtube/v3/channels';
    const qs = new URLSearchParams({ part:'statistics', id: activeChannelId, key: API_KEY });
    return `${base}?${qs.toString()}`;
  }
  async function fetchSubscribers(activeChannelId){
    const url = buildStatsUrl(activeChannelId);
    const data = await fetchJSON(url);
    if(!data.items || !data.items[0]) throw new Error('channel not found');
    const stats = data.items[0].statistics || {};
    if(typeof stats.subscriberCount === 'undefined') throw new Error('subscriberCount hidden');
    const count = Number(stats.subscriberCount);
    if(Number.isNaN(count)) throw new Error('invalid number');
    return count;
  }

  // ===== Counter Animation =====
  let lastValue = null;
  function animateCount(from, to, duration = 900){
    const el = $count;
    const start = performance.now();
    function frame(now){
      const t = Math.min(1, (now - start) / duration);
      const ease = 1 - Math.pow(1 - t, 3); // easeOutCubic
      const val = Math.round(from + (to - from) * ease);
      el.textContent = val.toLocaleString();
      if (t < 1) requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  // ===== Boot =====
  async function boot(){
    try{
      // 0) Connectivity ping
      try{
        await fetchJSON('https://www.googleapis.com/discovery/v1/apis?name=youtube');
        if(DEBUG_MODE) showDebug('connectivity OK');
      }catch(e){
        showCenter('Google API に到達できません。\\nネットワーク/ファイアウォール/SSL を確認してください。\\n詳細: '+(e.message||e));
        $count.textContent='—';
        return;
      }

      // 1) API key
      if(!isLikelyValidApiKey(API_KEY)){
        showCenter('APIキーが未設定または不正です。\\nURLに ?key=YOUR_KEY を付けてください。');
        $count.textContent = '設定エラー';
        return;
      }

      // 2) Channel id or handle
      let activeId = CHANNEL_ID;
      let resolvedBy = 'param-id';

      if(!isChannelId(activeId)){
        if(!HANDLE_INPUT){
          showCenter('id がUC形式ではありません。\\n?handle=@xxxx を指定するか、正しい UC... を設定してください。');
          $count.textContent = '設定エラー';
          return;
        }
        try{
          const resolved = await resolveChannelIdByHandle(HANDLE_INPUT);
          activeId = resolved.id;
          resolvedBy = resolved.method;
        }catch(e){
          showCenter('handle 解決に失敗: '+(e.message||e));
          $count.textContent = '—';
          return;
        }
      }

      // 3) Loop
      async function update(){
        try{
          hideCenter();
          const value = await fetchSubscribers(activeId);
          if(lastValue === null){
            lastValue = value;
            $count.textContent = value.toLocaleString();
          } else if (lastValue !== value){
            animateCount(lastValue, value);
            lastValue = value;
          }
          showDebug(`id=${activeId}\\nmethod=${resolvedBy}\\nvalue=${value}\\nkey=${maskKey(API_KEY)}`);
          showMsg('OK: 取得成功', 'ok');
        }catch(err){
          const m = String(err.message || err);
          showCenter('取得エラー:\\n'+m+"\\n\\n対処例:\\n• APIキーのアプリ制限を一時的に解除\\n• YouTube Data API v3 を有効化\\n• id/handle の再確認\\n• refreshを60以上に設定\\n");
          $count.textContent = '—';
        }
      }

      update();
      setInterval(update, REFRESH_SEC*1000);
    }catch(err){
      showCenter('設定エラー: '+(err.message||err));
      $count.textContent = '設定エラー';
    }
  }

  boot();
})();
