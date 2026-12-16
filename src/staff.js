import { supabase } from './supabase.js';
import * as XLSX from 'xlsx';

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function formatTokyo(value) {
  if (!value) return '';
  try {
    return new Intl.DateTimeFormat('ja-JP', {
      timeZone: 'Asia/Tokyo',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit'
    }).format(new Date(value));
  } catch {
    return value;
  }
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}


function setAdminTab(tabName, { scroll = false } = {}) {
  const tabs = [...document.querySelectorAll('[data-admin-tab]')];
  const panels = [...document.querySelectorAll('[data-admin-panel]')];
  if (!tabs.length || !panels.length) return;

  const requestedTab = tabs.find(tab => tab.dataset.adminTab === tabName && !tab.hidden);
  const activeTab = requestedTab || tabs.find(tab => !tab.hidden) || tabs[0];
  const activeName = activeTab?.dataset.adminTab;
  if (!activeName) return;

  tabs.forEach(tab => {
    const selected = tab === activeTab;
    tab.classList.toggle('active', selected);
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
  });

  panels.forEach(panel => {
    panel.hidden = panel.dataset.adminPanel !== activeName;
  });

  if (scroll) {
    const panel = panels.find(item => item.dataset.adminPanel === activeName);
    panel?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function initAdminTabs() {
  const tablist = document.querySelector('.admin-tabs');
  if (!tablist || tablist.dataset.tabsReady === 'true') return;
  tablist.dataset.tabsReady = 'true';
  tablist.setAttribute('role', 'tablist');

  tablist.querySelectorAll('[data-admin-tab]').forEach(tab => {
    tab.setAttribute('role', 'tab');
    tab.addEventListener('click', () => setAdminTab(tab.dataset.adminTab, { scroll: true }));
    tab.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      const visibleTabs = [...tablist.querySelectorAll('[data-admin-tab]')].filter(item => !item.hidden);
      const index = visibleTabs.indexOf(tab);
      if (index < 0 || !visibleTabs.length) return;
      const direction = event.key === 'ArrowRight' ? 1 : -1;
      const next = visibleTabs[(index + direction + visibleTabs.length) % visibleTabs.length];
      next.focus();
      setAdminTab(next.dataset.adminTab);
    });
  });

  document.querySelectorAll('[data-admin-panel]').forEach(panel => {
    panel.setAttribute('role', 'tabpanel');
  });

  setAdminTab('visitors');
}

async function waitForSession(timeoutMs = 5000) {
  const first = await supabase.auth.getSession();
  if (first.data.session) return first.data.session;

  return await new Promise(resolve => {
    let settled = false;
    const finish = session => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      subscription?.unsubscribe();
      resolve(session || null);
    };

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session) finish(session);
    });

    const timer = setTimeout(() => finish(null), timeoutMs);
  });
}

async function sessionAndProfile() {
  const session = await waitForSession();
  if (!session) {
    return { ok: false, reason: 'no_session', message: 'ログインセッションを確認できませんでした。' };
  }

  const { data: profile, error } = await supabase
    .from('staff_profiles')
    .select('display_name,role,is_active')
    .eq('user_id', session.user.id)
    .maybeSingle();

  if (error) {
    console.error('staff_profiles lookup failed:', error);
    return {
      ok: false,
      reason: 'profile_error',
      session,
      message: `管理者情報を読み込めませんでした: ${error.message}`,
      error
    };
  }

  if (!profile) {
    return {
      ok: false,
      reason: 'profile_missing',
      session,
      message: 'このログインユーザーに管理者情報が登録されていません。'
    };
  }

  if (!profile.is_active) {
    return {
      ok: false,
      reason: 'profile_inactive',
      session,
      message: 'この管理者アカウントは無効になっています。'
    };
  }

  return { ok: true, session, profile };
}


async function ownerMfa(auth) {
  const { data: level, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error) throw error;
  if (level.currentLevel === 'aal2') return true;
  const { data: factors, error: listError } = await supabase.auth.mfa.listFactors();
  if (listError) throw listError;
  let factor = factors.totp.find(f => f.status === 'verified');
  const panel = document.createElement('section');
  panel.className = 'phase-shell';
  panel.innerHTML = '<div class="phase-card"><h2>管理者 二段階認証</h2><p data-mfa-help></p><div data-mfa-qr></div><form><label>認証アプリの6桁コード<input name="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label><button class="btn primary" type="submit">認証する</button></form><p role="status"></p><button class="btn" type="button" data-cancel-mfa>ログアウト</button></div>';
  const form = panel.querySelector('form');
  const message = panel.querySelector('[role="status"]');
  const help = panel.querySelector('[data-mfa-help]');
  const qr = panel.querySelector('[data-mfa-qr]');
  if (!factor) {
    for (const old of (factors.all || []).filter(f => f.factor_type === 'totp' && f.status === 'unverified')) {
      const { error: cleanupError } = await supabase.auth.mfa.unenroll({factorId: old.id});
      if (cleanupError) throw cleanupError;
    }
    const { data, error: enrollError } = await supabase.auth.mfa.enroll({factorType:'totp', friendlyName:'THE YARN FAIR IN TOKYO'});
    if (enrollError) throw enrollError;
    factor = data;
    help.textContent = '初回のみ：スマートフォンの認証アプリでQRコードを読み取ってください。QRコードや秘密キーは他人に共有しないでください。';
    const img = document.createElement('img');
    img.alt = '認証アプリ登録用QRコード';
    img.width = 200;
    img.height = 200;
    img.src = data.totp.qr_code.startsWith('data:') ? data.totp.qr_code : 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(data.totp.qr_code);
    qr.append(img);
  } else {
    help.textContent = '認証アプリに表示される6桁のコードを入力してください。';
  }
  const login = document.querySelector('#staff-login');
  if (login) login.hidden = true;
  const root = document.querySelector('[data-protected-admin]') || login?.closest('section') || document.querySelector('footer');
  if (root && root !== login?.closest('section')) root.before(panel);
  else if (root) root.after(panel);
  else document.body.append(panel);
  panel.querySelector('[data-cancel-mfa]').addEventListener('click', async () => { await supabase.auth.signOut(); location.replace('/staff-login.html'); });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const button = form.querySelector('button');
    button.disabled = true;
    try {
      const { error: verifyError } = await supabase.auth.mfa.challengeAndVerify({factorId:factor.id,code:form.elements.code.value.trim()});
      if (verifyError) throw verifyError;
      qr.replaceChildren();
      const auth = await sessionAndProfile();
    if (!auth.ok) { await supabase.auth.signOut(); if(message) message.textContent = '管理権限がありません。'; return; }
    location.replace(auth.profile.role === 'admin' ? '/admin.html' : '/checkin.html');
    } catch { message.textContent = '認証できませんでした。最新の6桁コードを入力してください。'; }
    finally { button.disabled = false; }
  });
  return false;
}

async function requireStaff() {
  const auth = await sessionAndProfile();
  if (auth.ok) {
    if (document.querySelector('[data-admin-dashboard]')) {
      if (auth.profile.role !== 'admin') { location.replace('/checkin.html'); return null; }
      try { if (!(await ownerMfa(auth))) return null; }
      catch { await supabase.auth.signOut(); location.replace('/staff-login.html'); return null; }
    }
    return auth;
  }

  if (auth.reason === 'no_session') {
    location.replace('/staff-login.html');
    return null;
  }

  const protectedAdmin = document.querySelector('[data-protected-admin]');
  if (protectedAdmin) { await supabase.auth.signOut(); location.replace('/staff-login.html'); return null; }
  const mount = document.querySelector('[data-admin-dashboard], [data-checkin-result]');
  if (mount) {
    mount.innerHTML = `
      <div class="phase-card">
        <p class="status-error">${escapeHtml(auth.message)}</p>
        <p>ログイン認証は成功していますが、管理者権限の確認で停止しました。</p>
        <div class="phase-actions">
          <button class="btn" type="button" onclick="location.reload()">再確認</button>
          <button class="btn" type="button" onclick="staffLogout()">ログアウト</button>
        </div>
      </div>`;
  }
  return null;
}

document.querySelector('#staff-login')?.addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const message = form.querySelector('[data-login-message]');
  const button = form.querySelector('[data-login-button], button[type="submit"], button');
  const emailInput = form.elements.namedItem('email');
  const passwordInput = form.elements.namedItem('password');

  if (!(emailInput instanceof HTMLInputElement) || !(passwordInput instanceof HTMLInputElement)) {
    if (message) message.textContent = 'ログインフォームを正しく読み込めませんでした。ページを再読み込みしてください。';
    return;
  }

  if (button) button.disabled = true;
  if (message) message.textContent = '';

  try {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: emailInput.value.trim(),
      password: passwordInput.value
    });

    if (error || !data.session) {
      console.error('Supabase sign-in failed:', error);
      if (message) message.textContent = error?.message || 'メールアドレスまたはパスワードを確認してください。';
      return;
    }

    // Give the browser a brief moment to persist the Supabase session before navigation.
    await sleep(250);
    location.replace('/admin.html');
  } catch (error) {
    console.error('Staff login failed:', error);
    if (message) message.textContent = 'ログイン処理中にエラーが発生しました。もう一度お試しください。';
  } finally {
    if (button) button.disabled = false;
  }
});

window.staffLogout = async () => {
  await supabase.auth.signOut();
  location.href = '/staff-login.html';
};

async function loadAdmin() {
  const mount = document.querySelector('[data-admin-dashboard]');
  if (!mount) return;

  const auth = await requireStaff();
  if (!auth) return;
  const protectedAdmin = document.querySelector('[data-protected-admin]');
  if (protectedAdmin) protectedAdmin.hidden = false;

  document.querySelector('[data-staff-name]').textContent =
    `${auth.profile.display_name} (${auth.profile.role})`;

  const isAdmin = auth.profile.role === 'admin';
  document.querySelectorAll('[data-admin-only]').forEach(el => {
    // Do not force the CMS panel visible. Its visibility is controlled by the tabs.
    if (el.matches('[data-admin-tab]')) el.hidden = !isAdmin;
  });
  initAdminTabs();
  setAdminTab('visitors');

  const { data: registrations, error } = await supabase
    .from('registrations')
    .select(`
      id,registration_number,registered_at,planned_visit_dates,status,events!inner(event_code),
      visitors(full_name,company_name,email,phone,industry)
    `)
    .eq('events.event_code', 'TYF-TYO-SS27')
    .order('registered_at', { ascending: false })
    .limit(5000);

  if (error) {
    mount.innerHTML = `<p class="status-error">${escapeHtml(error.message)}</p>`;
    return;
  }

  const { data: checkins, error: checkinError } = await supabase
    .from('checkins')
    .select('registration_id,checked_in_at,checkin_kind,is_void')
    .eq('is_void', false)
    .order('checked_in_at', { ascending: true });

  if (checkinError) {
    mount.innerHTML = `<p class="status-error">${escapeHtml(checkinError.message)}</p>`;
    return;
  }

  const firstCheckin = new Map();
  (checkins || []).forEach(row => {
    if (!firstCheckin.has(row.registration_id)) firstCheckin.set(row.registration_id, row);
  });

  const total = registrations?.length || 0;
  const checkedIn = (registrations || []).filter(row => firstCheckin.has(row.id)).length;

  document.querySelector('[data-total-registrations]').textContent = total;
  document.querySelector('[data-total-checkins]').textContent = checkedIn;
  document.querySelector('[data-total-unchecked]').textContent = total - checkedIn;

  window.__TYF_EXPORT_ROWS__ = (registrations || []).map(row => ({
    'Registration No.': row.registration_number,
    'Registered At': formatTokyo(row.registered_at),
    'Company': row.visitors?.company_name || '',
    'Name': row.visitors?.full_name || '',
    'Email': row.visitors?.email || '',
    'Phone': row.visitors?.phone || '',
    'Industry': row.visitors?.industry || '',
    'Planned Dates': (row.planned_visit_dates || []).join(', '),
    'First Check-in': formatTokyo(firstCheckin.get(row.id)?.checked_in_at),
    'Status': row.status
  }));

  mount.innerHTML = `
    <div class="table-wrap">
      <table class="data-table">
        <thead><tr>
          <th>Registration</th><th>Company</th><th>Name</th><th>Email</th>
          <th>Phone</th><th>Planned dates</th><th>Check-in</th>
        </tr></thead>
        <tbody>${(registrations || []).map(row => `
          <tr>
            <td>${escapeHtml(row.registration_number)}</td>
            <td>${escapeHtml(row.visitors?.company_name)}</td>
            <td>${escapeHtml(row.visitors?.full_name)}</td>
            <td>${escapeHtml(row.visitors?.email)}</td>
            <td>${escapeHtml(row.visitors?.phone)}</td>
            <td>${escapeHtml((row.planned_visit_dates || []).join(', '))}</td>
            <td>${escapeHtml(formatTokyo(firstCheckin.get(row.id)?.checked_in_at) || 'Not checked in')}</td>
          </tr>`).join('')}</tbody>
      </table>
    </div>`;
}


window.exportCsv = () => {
  const rows = window.__TYF_EXPORT_ROWS__ || [];
  if (!rows.length) { alert('No registration data.'); return; }
  const headers = Object.keys(rows[0]);
  const quote = value => `"${String(value ?? '').replaceAll('"','""')}"`;
  const csv = '\ufeff' + [headers.map(quote).join(','), ...rows.map(row => headers.map(h => quote(row[h])).join(','))].join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `TYF_202703_${new Date().toISOString().slice(0,10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
};

window.exportExcel = () => {
  const rows = window.__TYF_EXPORT_ROWS__ || [];
  const workbook = XLSX.utils.book_new();
  const worksheet = XLSX.utils.json_to_sheet(rows);
  worksheet['!cols'] = [
    { wch: 26 }, { wch: 20 }, { wch: 24 }, { wch: 30 }, { wch: 18 },
    { wch: 28 }, { wch: 28 }, { wch: 18 }, { wch: 12 }
  ];
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Visitors');
  XLSX.writeFile(workbook, `TYF_202703_${new Date().toISOString().slice(0, 10)}.xlsx`);
};

function parseQrToken(rawValue) {
  const raw = String(rawValue || '').trim();
  if (!raw) return '';
  try {
    return new URL(raw).searchParams.get('token') || raw;
  } catch {
    return raw;
  }
}

window.lookupQrToken = async rawValue => {
  const auth = await requireStaff();
  if (!auth) return;

  const mount = document.querySelector('[data-checkin-result]');
  const token = parseQrToken(rawValue);
  if (!token) {
    mount.innerHTML = '<p class="status-error">QRコードまたは受付トークンを入力してください。</p>';
    return;
  }

  mount.innerHTML = '<p>検索しています…</p>';
  const { data, error } = await supabase.rpc('lookup_registration_by_qr', {
    p_qr_token: token
  });

  if (error || !data?.length) {
    mount.innerHTML = `<p class="status-error">${escapeHtml(error?.message || 'Registration not found.')}</p>`;
    return;
  }

  const row = data[0];
  const alreadyCheckedIn = Number(row.active_checkin_count) > 0;
  mount.innerHTML = `
    <h2>${escapeHtml(row.company_name)}</h2>
    <p>${escapeHtml(row.full_name)}</p>
    <p>${escapeHtml(row.registration_number)}</p>
    <p>${alreadyCheckedIn
      ? `受付済み：${escapeHtml(formatTokyo(row.first_checkin_at))}`
      : '未受付'}</p>
    <button class="btn primary" type="button"
      onclick="recordCheckin('${escapeHtml(row.registration_id)}', ${alreadyCheckedIn})">
      ${alreadyCheckedIn ? '再入場を記録' : '受付する'}
    </button>`;
};

window.recordCheckin = async (registrationId, forceReentry) => {
  const auth = await requireStaff();
  if (!auth) return;

  const mount = document.querySelector('[data-checkin-result]');
  mount.innerHTML = '<p>受付処理中…</p>';

  const { data, error } = await supabase.rpc('record_checkin', {
    p_registration_id: registrationId,
    p_device_label: navigator.userAgent.slice(0, 240),
    p_force_reentry: forceReentry
  });

  mount.innerHTML = error
    ? `<p class="status-error">${escapeHtml(error.message)}</p>`
    : `<h2>受付完了</h2><p>${escapeHtml(formatTokyo(data?.[0]?.checked_in_at))}</p>`;
};

let activeScanner = null;
window.startQrScanner = async () => {
  const auth = await requireStaff();
  if (!auth) return;

  const mount = document.querySelector('[data-checkin-result]');
  try {
    if (activeScanner) {
      await activeScanner.stop().catch(() => {});
      await activeScanner.clear().catch(() => {});
    }
    activeScanner = new Html5Qrcode('qr-reader');
    await activeScanner.start(
      { facingMode: 'environment' },
      { fps: 10, qrbox: { width: 250, height: 250 } },
      async decodedText => {
        await activeScanner.stop();
        await window.lookupQrToken(decodedText);
      },
      () => {}
    );
  } catch (error) {
    mount.innerHTML = `<p class="status-error">${escapeHtml(error.message)}</p>`;
  }
};

async function autoLookupFromUrl() {
  if (!document.querySelector('[data-checkin-result]')) return;
  const token = new URLSearchParams(location.search).get('token');
  if (token) await window.lookupQrToken(token);
}

loadAdmin();
autoLookupFromUrl();
