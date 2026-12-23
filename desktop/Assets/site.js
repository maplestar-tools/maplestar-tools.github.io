// 桌面版在工具箱網站載入時加上的小功能（用瀏覽器開網站不會有）
// 團隊分紅多一個「截遊戲畫面」按鈕；截好的圖當成 Ctrl+V 貼上，之後照網站原本的流程辨識
(() => {
    const host = window.chrome?.webview;
    if (!host || window !== window.top) return;

    const setup = () => {
        const paste = document.getElementById('btn-paste-drops');
        if (!paste || document.getElementById('btn-capture-drops')) return;
        const btn = document.createElement('button');
        btn.id = 'btn-capture-drops';
        btn.className = 'calc-btn btn-orange';
        btn.textContent = '📷 截遊戲畫面';
        btn.addEventListener('click', () => host.postMessage('capture-sale'));
        // 框過一次後會直接辨識，要改範圍時按這個；不常用，做成說明文字裡的小連結
        const pick = document.createElement('button');
        pick.id = 'btn-capture-pick';
        pick.type = 'button';
        pick.textContent = '重新框選';
        pick.style.cssText = 'background:none;border:0;padding:0;margin:0;font:inherit;color:#64b5f6;text-decoration:underline;cursor:pointer;';
        pick.addEventListener('click', () => host.postMessage('capture-sale-pick'));
        // 按鈕並排，放在原本「貼上販售截圖」的位置
        const box = document.createElement('div');
        box.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:8px;';
        paste.replaceWith(box);
        box.append(btn, paste);
        // 沒選王、辨識中不能按，和貼上按鈕一致
        const sync = () => { btn.disabled = pick.disabled = paste.disabled; };
        new MutationObserver(sync).observe(paste, { attributes: true, attributeFilter: ['disabled'] });
        sync();
        const desc = box.parentElement?.nextElementSibling;
        if (desc?.classList.contains('card-desc')) {
            desc.textContent = '先選賣家，在遊戲打開販售畫面，再按「截遊戲畫面」，物品和售價會自動填好。別人賣的物品再到該列改賣家。';
            // 第二行：只框第一次，位置不對時從這裡改
            desc.append(document.createElement('br'), '第一次要框選範圍，之後會記住；位置不對時可以', pick, '。');
        } else box.after(pick); // 找不到說明文字時也要按得到
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setup); else setup();

    // 程式傳來截好的圖（PNG 的 base64）
    host.addEventListener('message', e => {
        // 練功計時「填到網頁」：由網站的 main.js 接收
        if (e.data?.type === 'exp-result') {
            if (window.dispatchEvent(new CustomEvent('desktop-exp-result', { detail: e.data, cancelable: true })))
                alert('網站還沒有更新到可以接收練功計時的版本，請按上方的「重新整理」再試一次。');
            return;
        }
        if (e.data?.type !== 'sale-image') return;
        const bytes = Uint8Array.from(atob(e.data.png), c => c.charCodeAt(0));
        const data = new DataTransfer();
        data.items.add(new File([bytes], 'sale.png', { type: 'image/png' }));
        if (!document.getElementById('money-split')?.classList.contains('active')) document.getElementById('btn-tab-money')?.click();
        // 網站有處理貼上時會取消預設動作；沒人處理就提醒，不要默默沒反應
        if (document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })))
            alert('網頁沒有收到截圖，請改用「貼上販售截圖」。');
    });
})();
