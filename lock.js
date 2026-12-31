/**
 * ============================================================
 *  lock.js — 기존 앱용 "현관 잠금" 부품  v1.1 (2026-12-31: LOCK_CONFIG.sso가 있으면 가족 앱과 같은 비밀번호로 열림)
 *  쓰는 앱: mindlog, photobooth, photoist-studio (같은 파일을 앱마다 복사)
 * ============================================================
 *
 * ▶ 하는 일 (비유: 현관 도어락 + 출입증 자동 제시)
 *   1) 앱을 열면 첫 화면에 비밀번호 창을 띄운다. 처음엔 "비밀번호 만들기" 창이 뜬다.
 *   2) 비밀번호가 맞으면 서버가 "입장권(토큰)"을 준다. 이 기기에만 보관한다.
 *      (비밀번호 원문은 어디에도 저장하지 않음)
 *   3) 앱이 구글 서버(GAS)로 보내는 모든 요청에 입장권을 자동으로 붙인다.
 *      → 기존 app.js의 fetch 코드를 하나하나 고치지 않아도 된다.
 *   4) 서버가 "입장권 만료"라고 답하면 다시 잠금 화면을 띄운다.
 *   5) 관리자 기능은 Lock.requireAdmin()으로 "관리자 비밀번호"를 따로 확인한다.
 *
 * ▶ 사용법: index.html에서 app.js보다 "먼저" 넣는다.
 *   <script>
 *     window.LOCK_CONFIG = { appName: '마인드로그', gasUrl: 'https://script.google.com/macros/s/.../exec' };
 *   </script>
 *   <script src="lock.js"></script>
 *   <script src="app.js"></script>
 *
 * ▶ LOCK_CONFIG 항목
 *   appName       : 잠금 화면에 보일 앱 이름
 *   gasUrl        : 이 앱의 GAS 웹앱 주소 (이 주소로 가는 요청에만 입장권을 붙임)
 *   storageKey    : 기기에 입장권을 보관할 이름 (앱마다 다르게)
 *   accent        : 버튼 색
 *   emoji         : 잠금 화면 아이콘
 *   hasAdmin      : 관리자 비밀번호 기능 사용 여부
 *   skip()        : true를 돌려주면 잠금 없이 연다 (예: 방문객 QR 다운로드 화면)
 *   memberToken() : 회원 입장권을 돌려주는 함수 (photoist-studio 회원 기능용)
 *   onMemberExpired() : 서버가 "회원 로그인 만료"라고 할 때 부를 함수
 */
(function () {
  'use strict';

  /* ============================ CONFIG ============================ */
  var CFG = Object.assign({
    appName: '앱',
    gasUrl: '',
    storageKey: 'lock_token_v1',
    accent: '#4f46e5',
    emoji: '🔒',
    hasAdmin: false,
    skip: function () { return false; },
    memberToken: function () { return ''; },
    onMemberExpired: function () {},
    timeoutMs: 90000,          // 서버 응답 최대 대기 (사진·영상 업로드 고려 90초)
    sso: '',                   // 12-31 가족 앱과 같은 비밀번호로 열기: 가족앱 서버에 알린 이 앱 이름 (fam-sso.js 필요)
  }, window.LOCK_CONFIG || {});

  var ADMIN_KEY = CFG.storageKey + '_admin';   // 관리자 입장권은 창을 닫으면 사라지는 곳(sessionStorage)에
  var MIN_PW = 6;

  /* ============================ STATE ============================ */
  var state = {
    token: '',
    adminToken: '',
    lockedAtLoad: false,   // 처음 열 때 잠겨 있었는지 (풀면 새로고침해서 앱을 깨끗이 시작)
    busy: false,
  };

  /* ====================== 저장소 (try-catch 필수) ====================== */
  function readStore(storage, key) {
    try { return storage.getItem(key) || ''; } catch (e) { return ''; }
  }
  function writeStore(storage, key, val) {
    try { if (val) storage.setItem(key, val); else storage.removeItem(key); } catch (e) { /* 사파리 개인정보 모드 등 */ }
  }
  function loadTokens() {
    state.token = readStore(window.localStorage, CFG.storageKey) || readStore(window.sessionStorage, CFG.storageKey);
    state.adminToken = readStore(window.sessionStorage, ADMIN_KEY);
  }
  function saveToken(token, remember) {
    state.token = token || '';
    writeStore(window.localStorage, CFG.storageKey, remember ? state.token : '');
    writeStore(window.sessionStorage, CFG.storageKey, state.token);
  }
  function saveAdminToken(token) {
    state.adminToken = token || '';
    writeStore(window.sessionStorage, ADMIN_KEY, state.adminToken);
  }

  /* ====================== API: 서버 통신 ====================== */
  var nativeFetch = window.fetch.bind(window);

  function isGasUrl(url) {
    return !!CFG.gasUrl && typeof url === 'string' && url.indexOf(CFG.gasUrl) === 0;
  }

  // 모든 GAS 요청에 입장권을 자동으로 붙이는 fetch (기존 app.js 코드는 그대로 동작)
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url);
    if (!isGasUrl(url)) return nativeFetch(input, init);

    init = Object.assign({}, init || {});
    var method = String(init.method || 'GET').toUpperCase();
    var auth = { token: state.token };
    if (state.adminToken) auth.adminToken = state.adminToken;
    var member = '';
    try { member = CFG.memberToken() || ''; } catch (e) { member = ''; }
    if (member) auth.memberToken = member;

    if (method === 'POST' && typeof init.body === 'string') {
      try {
        var obj = JSON.parse(init.body);
        if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
          Object.keys(auth).forEach(function (k) { if (obj[k] === undefined) obj[k] = auth[k]; });
          init.body = JSON.stringify(obj);
        }
      } catch (e) { /* JSON이 아니면 그대로 보냄 */ }
      // CORS 사전 요청을 피하려면 text/plain이어야 함
      init.headers = { 'Content-Type': 'text/plain;charset=utf-8' };
    } else if (method === 'GET') {
      var sep = url.indexOf('?') > -1 ? '&' : '?';
      url += sep + Object.keys(auth).filter(function (k) { return auth[k]; })
        .map(function (k) { return k + '=' + encodeURIComponent(auth[k]); }).join('&');
      input = url;
    }

    // 응답이 너무 늦으면 끊기 (무한 로딩 방지)
    var timer = null;
    if (!init.signal && typeof AbortController !== 'undefined') {
      var ctrl = new AbortController();
      init.signal = ctrl.signal;
      timer = setTimeout(function () { ctrl.abort(); }, CFG.timeoutMs);
    }

    return nativeFetch(input, init).then(function (res) {
      if (timer) clearTimeout(timer);
      watchAuthError(res.clone());
      return res;
    }, function (err) {
      if (timer) clearTimeout(timer);
      throw err;
    });
  };

  // 서버가 "입장권 만료"라고 답했는지 몰래 확인
  function watchAuthError(res) {
    res.text().then(function (text) {
      if (!text || text.length > 2000 || text.indexOf('"code"') === -1) return;
      var data = null;
      try { data = JSON.parse(text); } catch (e) { return; }
      if (!data || data.ok !== false) return;
      if (data.code === 'AUTH') {
        saveToken('', false);
        saveAdminToken('');
        showLock('login', '입장 시간이 끝났습니다. 비밀번호를 다시 입력해 주세요.');
      } else if (data.code === 'ADMIN') {
        saveAdminToken('');
        toast('관리자 로그인이 필요합니다. 관리자 버튼을 다시 눌러 주세요.');
      } else if (data.code === 'MEMBER') {
        try { CFG.onMemberExpired(); } catch (e) { /* 무시 */ }
      }
    }).catch(function () {});
  }

  // 잠금 화면 자체가 쓰는 요청 (응답: {ok, data} 또는 {ok:false, error})
  function api(action, payload) {
    var body = Object.assign({ action: action }, payload || {});
    return window.fetch(CFG.gasUrl, { method: 'POST', body: JSON.stringify(body) })
      .then(function (res) {
        if (!res.ok) throw new Error('서버 응답 오류 (' + res.status + ')');
        return res.json().catch(function () { throw new Error('서버 응답을 읽을 수 없습니다. GAS 배포 상태를 확인해 주세요.'); });
      })
      .then(function (json) {
        if (!json || json.ok === false) {
          var err = new Error((json && (json.error || json.message)) || '알 수 없는 오류');
          err.code = json && json.code;
          throw err;
        }
        return json.data || json;
      })
      .catch(function (err) {
        if (err && err.name === 'AbortError') throw new Error('서버 응답이 너무 늦습니다. 잠시 후 다시 시도해 주세요.');
        if (err && err.name === 'TypeError') throw new Error('인터넷 연결을 확인해 주세요.');
        throw err;
      });
  }

  /* ============================ RENDER ============================ */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // 잠금 화면 모양 (앱의 Tailwind와 상관없이 단독으로 보이도록 직접 작성)
  function injectStyle() {
    if (document.getElementById('lkStyle')) return;
    var css = '' +
      'html.lk-locked body>*:not(#lkRoot):not(#lkToast){visibility:hidden!important}' +
      'html.lk-locked,html.lk-locked body{overflow:hidden!important}' +
      '#lkRoot{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;' +
      'padding:16px;background:rgba(15,23,42,.92);font-family:-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Noto Sans KR",sans-serif;' +
      '-webkit-font-smoothing:antialiased;visibility:visible!important}' +
      '#lkRoot[hidden]{display:none}' +
      '.lk-card{width:100%;max-width:380px;background:#fff;color:#0f172a;border-radius:24px;padding:28px 22px;' +
      'box-shadow:0 20px 50px rgba(0,0,0,.35);text-align:center}' +
      '.lk-emoji{font-size:40px;line-height:1;margin-bottom:10px}' +
      '.lk-title{font-size:20px;font-weight:800;margin:0 0 6px}' +
      '.lk-sub{font-size:14px;color:#475569;margin:0 0 18px;line-height:1.5;word-break:keep-all}' +
      '.lk-field{position:relative;margin-bottom:10px;text-align:left}' +
      '.lk-field label{display:block;font-size:13px;font-weight:700;color:#334155;margin:0 0 6px}' +
      '.lk-input{width:100%;box-sizing:border-box;height:48px;border:1.5px solid #cbd5e1;border-radius:14px;padding:0 64px 0 14px;' +
      'font-size:16px;background:#f8fafc;color:#0f172a;outline:none}' +
      '.lk-input:focus{border-color:' + CFG.accent + ';background:#fff}' +
      '.lk-eye{position:absolute;right:6px;bottom:2px;height:44px;min-width:52px;border:0;background:none;color:#64748b;font-size:13px;font-weight:700;cursor:pointer}' +
      '.lk-check{display:flex;align-items:center;gap:8px;font-size:14px;color:#334155;margin:6px 0 14px;min-height:44px;cursor:pointer;text-align:left}' +
      '.lk-check input{width:20px;height:20px;accent-color:' + CFG.accent + '}' +
      '.lk-btn{width:100%;height:50px;border:0;border-radius:14px;background:' + CFG.accent + ';color:#fff;font-size:16px;font-weight:800;cursor:pointer}' +
      '.lk-btn[disabled]{opacity:.55;cursor:wait}' +
      '.lk-btn2{width:100%;height:46px;border:1.5px solid #cbd5e1;border-radius:14px;background:#fff;color:#334155;font-size:15px;font-weight:700;cursor:pointer;margin-top:8px}' +
      '.lk-err{min-height:20px;color:#dc2626;font-size:13px;font-weight:700;margin:4px 0 8px;word-break:keep-all}' +
      '.lk-help{font-size:12px;color:#64748b;margin-top:14px;line-height:1.5;word-break:keep-all}' +
      '.lk-spin{width:28px;height:28px;border:3px solid #e2e8f0;border-top-color:' + CFG.accent + ';border-radius:50%;margin:8px auto 14px;animation:lkspin 1s linear infinite}' +
      '@keyframes lkspin{to{transform:rotate(360deg)}}' +
      '#lkModal{position:fixed;inset:0;z-index:2147483001;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(15,23,42,.7);' +
      'font-family:-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Noto Sans KR",sans-serif}' +
      '#lkModal[hidden]{display:none}' +
      '#lkToast{position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:2147483002;background:#0f172a;color:#fff;' +
      'padding:12px 18px;border-radius:14px;font-size:14px;font-weight:700;max-width:90vw;text-align:center;' +
      'font-family:-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Noto Sans KR",sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.3)}' +
      '#lkToast[hidden]{display:none}';
    var st = document.createElement('style');
    st.id = 'lkStyle';
    st.textContent = css;
    (document.head || document.documentElement).appendChild(st);
  }

  function ensureRoot(id) {
    var el = document.getElementById(id);
    if (!el) {
      el = document.createElement('div');
      el.id = id;
      el.hidden = true;
      document.body.appendChild(el);
    }
    return el;
  }

  function pwField(id, label, autocomplete) {
    return '<div class="lk-field"><label for="' + id + '">' + esc(label) + '</label>' +
      '<input class="lk-input" id="' + id + '" type="password" autocomplete="' + autocomplete + '" maxlength="100" required>' +
      '<button type="button" class="lk-eye" data-eye="' + id + '" aria-label="비밀번호 보기">보기</button></div>';
  }

  // 잠금 화면 그리기. mode: loading | setup | login | error
  function showLock(mode, message) {
    document.documentElement.classList.add('lk-locked');
    if (!document.body) { document.addEventListener('DOMContentLoaded', function () { showLock(mode, message); }); return; }
    var root = ensureRoot('lkRoot');
    var name = esc(CFG.appName);
    var html = '<div class="lk-card" role="dialog" aria-modal="true" aria-labelledby="lkTitle"><div class="lk-emoji">' + esc(CFG.emoji) + '</div>';

    if (mode === 'loading') {
      html += '<p class="lk-title" id="lkTitle">' + name + '</p><div class="lk-spin"></div><p class="lk-sub">서버를 확인하고 있어요…</p>';
    } else if (mode === 'error') {
      html += '<p class="lk-title" id="lkTitle">연결할 수 없어요</p><p class="lk-sub">' + esc(message || '인터넷 연결을 확인해 주세요.') + '</p>' +
        '<button class="lk-btn" type="button" id="lkRetry">다시 시도</button>';
    } else {
      var isSetup = mode === 'setup';
      html += '<p class="lk-title" id="lkTitle">' + (isSetup ? name + ' 비밀번호 만들기' : name) + '</p>' +
        '<p class="lk-sub">' + (isSetup
          ? '처음 한 번만 정하면 됩니다. ' + MIN_PW + '자 이상, 다른 곳에서 쓰지 않는 비밀번호로 정해 주세요.'
          : useSso() ? '가족 앱과 같은 비밀번호를 넣어 주세요.' : '비밀번호를 입력해야 들어갈 수 있어요.') + '</p>' +
        '<form id="lkForm" novalidate>' +
        pwField('lkPw', isSetup ? '새 비밀번호' : '비밀번호', isSetup ? 'new-password' : 'current-password') +
        (isSetup ? pwField('lkPw2', '새 비밀번호 한 번 더', 'new-password') : '') +
        '<label class="lk-check"><input type="checkbox" id="lkRemember" checked> 이 기기 기억하기 (30일)</label>' +
        '<p class="lk-err" id="lkErr" role="alert">' + esc(message || '') + '</p>' +
        '<button class="lk-btn" type="submit" id="lkSubmit">' + (isSetup ? '만들고 시작하기' : '열기') + '</button>' +
        '</form>' +
        '<p class="lk-help">' + (isSetup
          ? '비밀번호는 알아볼 수 없게 바꿔서 서버에만 저장돼요.'
          : useSso() ? esc(window.FamSSO.HELP) : '비밀번호를 잊었다면 Apps Script 편집기에서 비밀번호 초기화 함수를 실행하세요.') + '</p>';
    }
    html += '</div>';
    root.innerHTML = html;
    root.hidden = false;
    root.setAttribute('data-mode', mode);

    var form = document.getElementById('lkForm');
    if (form) {
      form.addEventListener('submit', function (e) { e.preventDefault(); submitLock(mode); });
      setTimeout(function () { var f = document.getElementById('lkPw'); if (f) f.focus(); }, 50);
    }
    var retry = document.getElementById('lkRetry');
    if (retry) retry.addEventListener('click', start);
  }

  function hideLock() {
    var root = document.getElementById('lkRoot');
    if (root) { root.hidden = true; root.innerHTML = ''; }
    document.documentElement.classList.remove('lk-locked');
  }

  function toast(msg) {
    if (!document.body) return;
    var t = ensureRoot('lkToast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast._timer);
    toast._timer = setTimeout(function () { t.hidden = true; }, 3000);
  }

  // 작은 창(관리자 비밀번호, 설정)
  function showModal(innerHtml) {
    var m = ensureRoot('lkModal');
    m.innerHTML = '<div class="lk-card" role="dialog" aria-modal="true">' + innerHtml + '</div>';
    m.hidden = false;
    return m;
  }
  function closeModal() {
    var m = document.getElementById('lkModal');
    if (m) { m.hidden = true; m.innerHTML = ''; }
  }

  // "보기" 버튼: 비밀번호 글자 보이기/숨기기
  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest && e.target.closest('[data-eye]');
    if (!b) return;
    var input = document.getElementById(b.getAttribute('data-eye'));
    if (!input) return;
    var show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    b.textContent = show ? '숨기기' : '보기';
  });

  /* ============================ EVENTS ============================ */
  function val(id) { var el = document.getElementById(id); return el ? el.value : ''; }
  function setErr(id, msg) { var el = document.getElementById(id); if (el) el.textContent = msg || ''; }
  function setBusy(id, busy, label) {
    var b = document.getElementById(id);
    if (!b) return;
    b.disabled = !!busy;
    if (label) b.textContent = label;
  }

  // 12-31 가족 앱과 같은 비밀번호: 가족앱 서버 통행증 → 이 앱 서버 입장권
  function useSso() { return !!(CFG.sso && window.FamSSO); }
  function ssoEnter(tickets) {
    if (!tickets || !tickets[CFG.sso]) return Promise.reject(new Error('비밀번호를 확인하지 못했어요.'));
    return api('AUTH_SSO', { ticket: tickets[CFG.sso] });
  }

  function submitLock(mode) {
    if (state.busy) return; // 두 번 누름 방지
    var pw = val('lkPw');
    var remember = !!(document.getElementById('lkRemember') || {}).checked;
    if (!pw) return setErr('lkErr', '비밀번호를 입력해 주세요.');
    if (mode === 'setup') {
      if (pw.length < MIN_PW) return setErr('lkErr', '비밀번호는 ' + MIN_PW + '자 이상이어야 합니다.');
      if (pw !== val('lkPw2')) return setErr('lkErr', '두 비밀번호가 서로 다릅니다.');
    }
    state.busy = true;
    setErr('lkErr', '');
    setBusy('lkSubmit', true, '확인 중…');

    var req = useSso() && mode !== 'setup'
      ? window.FamSSO.withPassword(CFG.sso, pw, remember).then(ssoEnter)
      : mode === 'setup' ? api('AUTH_SETUP', { newPassword: pw }) : api('AUTH_LOGIN', { password: pw });
    req.then(function (data) {
      saveToken(data.token, remember);
      unlocked();
    }).catch(function (err) {
      setErr('lkErr', err.message);
      setBusy('lkSubmit', false, mode === 'setup' ? '만들고 시작하기' : '열기');
      if (/이미 있습니다/.test(err.message)) setTimeout(function () { showLock('login'); }, 1200);
    }).then(function () { state.busy = false; });
  }

  // 잠금이 풀렸을 때: 처음부터 잠겨 있었다면 새로고침해서 앱이 입장권을 갖고 깨끗이 시작하게 함
  function unlocked() {
    if (state.lockedAtLoad) {
      showLock('loading');
      window.location.reload();
      return;
    }
    hideLock();
    toast('열렸습니다.');
  }

  /* ====================== 관리자 비밀번호 ====================== */
  // 관리자 기능 앞에서 부른다: Lock.requireAdmin().then(function (ok) { if (ok) 관리자창열기(); })
  function requireAdmin() {
    if (state.adminToken) return Promise.resolve(true);
    return new Promise(function (resolve) {
      showModal('<div class="lk-emoji">🛡️</div><p class="lk-title">관리자 확인</p><div class="lk-spin"></div>');
      api('AUTH_STATUS').then(function (st) {
        var isSetup = !st.hasAdmin;
        var m = showModal('<div class="lk-emoji">🛡️</div>' +
          '<p class="lk-title">' + (isSetup ? '관리자 비밀번호 만들기' : '관리자 확인') + '</p>' +
          '<p class="lk-sub">' + (isSetup ? '앱을 열 때 넣는 비밀번호와 다른 비밀번호로 정해 주세요. 관리자만 알아야 해요.' : '관리자 비밀번호를 입력해 주세요.') + '</p>' +
          '<form id="lkAdminForm" novalidate>' +
          pwField('lkAPw', isSetup ? '새 관리자 비밀번호' : '관리자 비밀번호', isSetup ? 'new-password' : 'current-password') +
          (isSetup ? pwField('lkAPw2', '한 번 더', 'new-password') : '') +
          '<p class="lk-err" id="lkAErr" role="alert"></p>' +
          '<button class="lk-btn" type="submit" id="lkASubmit">확인</button>' +
          '<button class="lk-btn2" type="button" id="lkACancel">닫기</button></form>');
        setTimeout(function () { var f = document.getElementById('lkAPw'); if (f) f.focus(); }, 50);
        m.querySelector('#lkACancel').addEventListener('click', function () { closeModal(); resolve(false); });
        m.querySelector('#lkAdminForm').addEventListener('submit', function (e) {
          e.preventDefault();
          if (state.busy) return;
          var pw = val('lkAPw');
          if (!pw) return setErr('lkAErr', '비밀번호를 입력해 주세요.');
          if (isSetup) {
            if (pw.length < MIN_PW) return setErr('lkAErr', MIN_PW + '자 이상이어야 합니다.');
            if (pw !== val('lkAPw2')) return setErr('lkAErr', '두 비밀번호가 서로 다릅니다.');
          }
          state.busy = true;
          setBusy('lkASubmit', true, '확인 중…');
          api(isSetup ? 'AUTH_ADMIN_SETUP' : 'AUTH_ADMIN_LOGIN', isSetup ? { newPassword: pw } : { password: pw })
            .then(function (data) {
              saveAdminToken(data.adminToken);
              closeModal();
              resolve(true);
            })
            .catch(function (err) {
              setErr('lkAErr', err.message);
              setBusy('lkASubmit', false, '확인');
            })
            .then(function () { state.busy = false; });
        });
      }).catch(function (err) {
        showModal('<div class="lk-emoji">⚠️</div><p class="lk-title">확인할 수 없어요</p><p class="lk-sub">' + esc(err.message) + '</p>' +
          '<button class="lk-btn2" type="button" id="lkACancel">닫기</button>');
        document.getElementById('lkACancel').addEventListener('click', function () { closeModal(); resolve(false); });
      });
    });
  }

  /* ====================== 설정 창 (비밀번호 바꾸기·잠그기) ====================== */
  function openSettings() {
    var m = showModal('<div class="lk-emoji">⚙️</div><p class="lk-title">잠금 설정</p>' +
      '<p class="lk-sub">' + esc(CFG.appName) + '의 비밀번호를 관리합니다.</p>' +
      (useSso()
        ? '<p class="lk-sub" style="text-align:left">🔑 이 앱은 가족 앱과 같은 <b>비밀번호</b>로 열려요. ' + esc(window.FamSSO.HELP) + '</p>'
        : '<button class="lk-btn" type="button" id="lkSChange">비밀번호 바꾸기</button>') +
      (CFG.hasAdmin ? '<button class="lk-btn2" type="button" id="lkSAdmin">관리자 비밀번호 바꾸기</button>' : '') +
      '<button class="lk-btn2" type="button" id="lkSLock">이 기기 잠그기 (로그아웃)</button>' +
      '<button class="lk-btn2" type="button" id="lkSClose">닫기</button>');
    m.querySelector('#lkSClose').addEventListener('click', closeModal);
    m.querySelector('#lkSLock').addEventListener('click', logout);
    var c = m.querySelector('#lkSChange');
    if (c) c.addEventListener('click', function () { changeForm(false); });
    var a = m.querySelector('#lkSAdmin');
    if (a) a.addEventListener('click', function () { changeForm(true); });
  }

  function changeForm(isAdmin) {
    var m = showModal('<div class="lk-emoji">' + (isAdmin ? '🛡️' : '🔑') + '</div>' +
      '<p class="lk-title">' + (isAdmin ? '관리자 비밀번호 바꾸기' : '비밀번호 바꾸기') + '</p>' +
      '<p class="lk-sub">' + (isAdmin ? '바꾸면 다른 기기의 관리자 로그인이 풀립니다.' : '바꾸면 다른 기기는 모두 다시 비밀번호를 입력해야 해요.') + '</p>' +
      '<form id="lkCForm" novalidate>' +
      pwField('lkCPw', '지금 비밀번호', 'current-password') +
      pwField('lkCNew', '새 비밀번호 (' + MIN_PW + '자 이상)', 'new-password') +
      pwField('lkCNew2', '새 비밀번호 한 번 더', 'new-password') +
      '<p class="lk-err" id="lkCErr" role="alert"></p>' +
      '<button class="lk-btn" type="submit" id="lkCSubmit">바꾸기</button>' +
      '<button class="lk-btn2" type="button" id="lkCCancel">닫기</button></form>');
    m.querySelector('#lkCCancel').addEventListener('click', closeModal);
    m.querySelector('#lkCForm').addEventListener('submit', function (e) {
      e.preventDefault();
      if (state.busy) return;
      var cur = val('lkCPw'), nw = val('lkCNew');
      if (!cur || !nw) return setErr('lkCErr', '빈칸을 모두 채워 주세요.');
      if (nw.length < MIN_PW) return setErr('lkCErr', '새 비밀번호는 ' + MIN_PW + '자 이상이어야 합니다.');
      if (nw !== val('lkCNew2')) return setErr('lkCErr', '새 비밀번호 두 개가 서로 다릅니다.');
      state.busy = true;
      setBusy('lkCSubmit', true, '바꾸는 중…');
      api(isAdmin ? 'AUTH_ADMIN_CHANGE' : 'AUTH_CHANGE', { password: cur, newPassword: nw })
        .then(function (data) {
          if (isAdmin) saveAdminToken(data.adminToken);
          else saveToken(data.token, !!readStore(window.localStorage, CFG.storageKey));
          closeModal();
          toast('비밀번호를 바꿨습니다.');
        })
        .catch(function (err) {
          setErr('lkCErr', err.message);
          setBusy('lkCSubmit', false, '바꾸기');
        })
        .then(function () { state.busy = false; });
    });
  }

  function logout() {
    var p = state.token ? api('AUTH_LOGOUT').catch(function () {}) : Promise.resolve();
    p.then(function () {
      saveToken('', false);
      saveAdminToken('');
      closeModal();
      state.lockedAtLoad = true;
      showLock('login', '잠갔습니다.');
    });
  }

  /* ============================ 시작 ============================ */
  function start() {
    if (!CFG.gasUrl) { showLock('error', 'LOCK_CONFIG.gasUrl(서버 주소)이 비어 있습니다.'); return; }
    if (state.token) {
      // 기억된 입장권이 있으면 바로 열고, 뒤에서 몰래 확인 (기다리지 않아 빠름)
      api('AUTH_CHECK').then(function (r) {
        if (!r.valid) {
          saveToken('', false);
          saveAdminToken('');
          state.lockedAtLoad = true;
          showLock('login', '입장 시간이 끝났습니다. 비밀번호를 다시 입력해 주세요.');
        } else if (!r.admin && state.adminToken) {
          saveAdminToken('');
        }
      }).catch(function () { /* 인터넷이 잠깐 끊겨도 앱은 계속 쓸 수 있게 둠 */ });
      return;
    }
    state.lockedAtLoad = true;
    showLock('loading');
    if (useSso()) {   // 12-31 이 기기에서 다른 가족 앱에 들어와 있으면 비밀번호 없이 열기
      window.FamSSO.silent(CFG.sso).then(function (tk) { return tk ? ssoEnter(tk) : null; })
        .then(function (data) { if (data && data.token) { saveToken(data.token, true); unlocked(); } else showLock('login'); })
        .catch(function () { showLock('login'); });
      return;
    }
    api('AUTH_STATUS').then(function (st) {
      showLock(st.hasPassword ? 'login' : 'setup');
    }).catch(function (err) {
      showLock('error', err.message);
    });
  }

  // 공개 함수 (app.js에서 사용)
  window.Lock = {
    requireAdmin: requireAdmin,
    isAdmin: function () { return !!state.adminToken; },
    clearAdmin: function () { saveAdminToken(''); },
    openSettings: openSettings,
    logout: logout,
    toast: toast,
  };

  // 방문객 화면 등 잠금이 필요 없는 경우
  var skipped = false;
  try { skipped = !!CFG.skip(); } catch (e) { skipped = false; }
  loadTokens();
  if (skipped) return;

  injectStyle();
  if (!state.token) document.documentElement.classList.add('lk-locked'); // 화면이 그려지기 전에 먼저 가림
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
