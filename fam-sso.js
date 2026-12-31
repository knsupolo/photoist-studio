/**
 * fam-sso.js — 가족 비밀번호 하나로 (2026-12-31, 듀엣)
 * 따로 서버를 쓰는 가족 앱(스키 시즌·가족 앨범·가족 대시보드·방학 계획표·마인드로그·포토이스트)이
 * 가족앱 서버(논술홈런·공부방과 같은 서버)의 '비밀번호'로 열리게 해 주는 작은 부품이에요.
 *  1) 이 기기에서 다른 가족 앱에 들어와 있으면(입장권이 남아 있으면) 비밀번호 없이 조용히 통행증을 받아요.
 *  2) 아니면 '비밀번호'를 넣으면 가족앱 서버가 확인하고 통행증(2분, 한 번만)을 줘요.
 *  3) 앱은 그 통행증을 자기 서버에 보내 자기 입장권을 받아요. 비밀번호는 가족앱 서버에만 가요.
 * 비밀번호 자체는 어디에도 저장하지 않아요. 비밀번호 바꾸기는 논술홈런·챙김이·영단어 저금통 부모 설정이나
 * 별정원 공부방 어른 메뉴에서 해요. 한 곳에서 바꾸면 모든 가족 앱이 같이 바뀌어요.
 */
(function () {
  'use strict';
  if (window.FamSSO) return;
  var URL = 'https://script.google.com/macros/s/AKfycbzctZ4rIchCJ72gkS3NUZJrEFgo7oE5Wvat1hlJ873sqM0wZwCf7-2TYLhejMrp7d918A/exec';
  var OWN = 'famsso_token';   // 이 부품이 받은 가족 입장권 (다른 가족 앱도 같이 씀)
  var KEYS = [OWN, 'nonsul_token', 'study_family', 'eng_family', 'chaenggim_family', 'kidsgames_token', 'ujib_token', 'daeip_token', 'osaka_token', 'trip_token'];
  var HELP = '비밀번호는 논술홈런·챙김이·영단어 저금통의 부모 설정이나 별정원 공부방 어른 메뉴에서 바꿔요. 한 곳에서 바꾸면 모든 가족 앱이 같이 바뀌어요.';
  function get(k) { var v = ''; try { v = localStorage.getItem(k) || ''; } catch (e) {} if (!v) { try { v = sessionStorage.getItem(k) || ''; } catch (e) {} } return v; }
  function put(k, v, remember) {
    try { localStorage.removeItem(k); } catch (e) {}
    try { sessionStorage.removeItem(k); } catch (e) {}
    if (!v) return;
    try { (remember ? localStorage : sessionStorage).setItem(k, v); } catch (e) {}
  }
  function post(body) {
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 30000) : 0;
    return fetch(URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), signal: ctrl ? ctrl.signal : undefined })
      .then(function (r) { return r.json(); })
      .finally(function () { if (timer) clearTimeout(timer); });
  }
  function appsOf(apps) { return Array.isArray(apps) ? apps : [apps]; }
  /** 이 기기의 다른 가족 앱 입장권으로 조용히 통행증 받기. 없거나 끝났으면 null */
  async function silent(apps) {
    var seen = {};
    for (var i = 0; i < KEYS.length; i++) {
      var t = get(KEYS[i]);
      if (!t || seen[t]) continue;
      seen[t] = 1;
      var r;
      try { r = await post({ action: 'ssoTicket', payload: { apps: appsOf(apps), famToken: t } }); } catch (e) { return null; }
      if (r && r.ok && r.data && r.data.auth && r.data.tickets) return r.data.tickets;
      if (KEYS[i] === OWN) put(OWN, '');   // 끝난 입장권은 치움
    }
    return null;
  }
  /** 비밀번호로 통행증 받기. 틀리면 오류(서버 문구: '비밀번호가 맞지 않아요. (1/5)' 등) */
  async function withPassword(apps, password, remember) {
    var r = await post({ action: 'ssoTicket', payload: { apps: appsOf(apps), password: String(password || '') } });
    if (!r || !r.ok || !r.data || !r.data.tickets) throw new Error((r && r.error) || '비밀번호를 확인하지 못했어요. 잠시 뒤 다시 해 주세요.');
    if (r.data.token) put(OWN, r.data.token, remember !== false);
    return r.data.tickets;
  }
  window.FamSSO = { silent: silent, withPassword: withPassword, HELP: HELP, URL: URL };
})();
