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
        <button class="btn" id="save-qr" type="button">${lang === 'en' ? 'SAVE QR' : 'QRを保存'}</button>
        <button class="btn" type="button" data-action="print-page">${lang === 'en' ? 'PRINT' : '印刷'}</button>
      </div>
      <p>${result.emailSent
        ? (lang === 'en' ? 'A confirmation email has been sent.' : '登録完了メールを送信しました。')
        : (lang === 'en' ? 'Registration succeeded. Please save the QR code. We could not confirm email delivery.' : '登録は完了しました。確認メールの送信を確認できなかったため、QRコードを保存してください。')}</p>
    </div>`;

  document.querySelector('#save-qr')?.addEventListener('click', () => {
    const link = document.createElement('a');
    link.href = result.qrDataUrl;
    link.download = `THE-YARN-FAIR-${result.registrationNumber}.png`;
    link.click();
  });
}
}
window.addEventListener('tyf-language-change',renderResult);
renderResult();
