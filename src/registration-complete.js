
function makeFile(dataUrl, filename) {
  const bytes = Uint8Array.from(atob(dataUrl.split(',')[1]), c => c.charCodeAt(0));
  return new File([bytes], filename, {type:'image/png'});
}
function shareOrDownload(event, link, file, hint) {
  if (!file || !navigator.share || !navigator.canShare?.({files:[file]})) return;
  event.preventDefault();
  navigator.share({files:[file]}).catch(error => {
    if (error?.name !== 'AbortError') hint.hidden = false;
  });
}
function printOrShare(file, hint) {
  // Mobile in-app browsers may silently ignore window.print(). The native
  // share sheet exposes Save to Files and Print where supported.
  if (/iPhone|iPad|iPod|Android/i.test(navigator.userAgent) &&
      file && navigator.share && navigator.canShare?.({files:[file]})) {
    navigator.share({files:[file]}).catch(error => {
      if (error?.name !== 'AbortError') hint.hidden = false;
    });
  } else {
    hint.hidden = false;
    window.print();
  }
}
const mount = document.querySelector('[data-registration-complete]');
function renderResult(){
const lang = document.documentElement.lang === 'en' ? 'en' : 'ja';
let result = null;

try {
  result = JSON.parse(localStorage.getItem('tyf-202703-registration-result') || 'null');
  if (result && Date.now() - Number(result.savedAt || 0) > 24 * 60 * 60 * 1000) {
    result = null;
    localStorage.removeItem('tyf-202703-registration-result');
  }
} catch {
  result = null;
}

if (!result) {
  mount.innerHTML = lang === 'en'
    ? '<p>No recent registration result is available in this browser.</p>'
    : '<p>このブラウザには直近の登録結果がありません。</p>';
} else {
  mount.innerHTML = `
    <div class="qr-result" style="overflow-wrap:anywhere"><p>2027.03.23–25 · WITH HARAJUKU HALL</p>
      <h1>${lang === 'en' ? 'Registration complete' : '来場登録が完了しました'}</h1>
      <p><strong>${lang === 'en' ? 'Registration No.' : '受付番号'}:</strong><br>${result.registrationNumber}</p>
      <img id="visitor-qr-image" style="max-width:100%" src="${result.qrDataUrl}" alt="Visitor QR code">
      <p>${lang === 'en' ? 'Please present this QR code at reception.' : '会場受付でこのQRコードをご提示ください。'}</p>
      <div class="phase-actions" style="justify-content:center">
        <a class="btn" id="save-qr" download>${lang === 'en' ? 'SAVE QR' : 'QRを保存'}</a>
        <button class="btn" type="button" id="print-qr">${lang === 'en' ? 'PRINT' : '印刷'}</button>
      </div>
      <p id="qr-save-help" style="font-size:0.9em">${lang === 'en' ? 'On iPhone, use the share menu to Save Image, Save to Files or Print. If the app does not support these options, touch and hold the QR image or take a screenshot and print it from Photos.' : 'iPhoneでは共有メニューから「画像を保存」「ファイルに保存」「プリント」を選択できます。アプリ内で操作できない場合はQR画像を長押し、またはスクリーンショットを撮り、写真アプリから印刷してください。'}</p>
      <p>${result.emailQueued
        ? (lang === 'en' ? 'Your confirmation email is queued. It may arrive the following day during busy periods. Please save your QR code now.' : '確認メールは順次送信します。混雑時は翌日以降になる場合があります。QRコードは今すぐ保存してください。')
        : result.emailSent
        ? (lang === 'en' ? 'A confirmation email has been sent.' : '登録完了メールを送信しました。')
        : (lang === 'en' ? 'Registration succeeded. Please save the QR code. We could not confirm email delivery.' : '登録は完了しました。確認メールの送信を確認できなかったため、QRコードを保存してください。')}</p>
    </div>`;

  const link = document.querySelector('#save-qr');
  const hint = document.querySelector('#qr-save-help');
  const filename = `THE-YARN-FAIR-${result.registrationNumber}.png`;
  link.href = result.qrDataUrl;
  link.download = filename;
  let file;
  try { file = makeFile(result.qrDataUrl, filename); } catch {}
  link.addEventListener('click', event => shareOrDownload(event, link, file, hint));
  document.querySelector('#print-qr').addEventListener('click', () => printOrShare(file, hint));
}
}
window.addEventListener('tyf-language-change',renderResult);
renderResult();
