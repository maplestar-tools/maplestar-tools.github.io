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
        // 框過一次後會直接辨識，要改範圍時按這個
        const pick = document.createElement('button');
        pick.id = 'btn-capture-pick';
        pick.className = 'calc-btn btn-gray';
        pick.textContent = '重新框選';
        pick.style.cssText = 'white-space:nowrap;padding-left:10px;padding-right:10px;font-size:13px;';
        pick.addEventListener('click', () => host.postMessage('capture-sale-pick'));
        // 按鈕並排，放在原本「貼上銷售截圖」的位置
        const box = document.createElement('div');
        box.style.cssText = 'display:grid;grid-template-columns:1fr auto 1fr;gap:8px;';
        paste.replaceWith(box);
        box.append(btn, pick, paste);
        // 沒選王、辨識中不能按，和貼上按鈕一致
        const sync = () => { btn.disabled = pick.disabled = paste.disabled; };
        new MutationObserver(sync).observe(paste, { attributes: true, attributeFilter: ['disabled'] });
        sync();
        const desc = box.parentElement?.nextElementSibling;
        if (desc?.classList.contains('card-desc')) desc.textContent = '先選賣家，在遊戲打開銷售畫面，再按「截遊戲畫面」，物品和售價會自動填好（第一次要先框選範圍）。也可以用 Win + Shift + S 框選後按「貼上銷售截圖」。別人賣的物品再到該列改賣家。';
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setup); else setup();

    // 程式傳來截好的圖（PNG 的 base64）
    host.addEventListener('message', e => {
        if (e.data?.type !== 'sale-image') return;
        const bytes = Uint8Array.from(atob(e.data.png), c => c.charCodeAt(0));
        const data = new DataTransfer();
        data.items.add(new File([bytes], 'sale.png', { type: 'image/png' }));
        if (!document.getElementById('money-split')?.classList.contains('active')) document.getElementById('btn-tab-money')?.click();
        // 網站有處理貼上時會取消預設動作；沒人處理就提醒，不要默默沒反應
        if (document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })))
            alert('網頁沒有收到截圖，請改用「貼上銷售截圖」。');
    });
})();
