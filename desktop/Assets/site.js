// 桌面版在工具箱網站載入時加上的小功能（用瀏覽器開網站不會有）
// 團隊分紅和經驗計算各多一個「截遊戲畫面」按鈕；截好的圖當成 Ctrl+V 貼上，之後照網站原本的流程辨識
(() => {
    const host = window.chrome?.webview;
    if (!host || window !== window.top) return;
    // DPM 估算看到這個，才會在技能旁邊顯示「測速」按鈕；key = 設定好的快捷鍵
    window.skillSpeed = { key: '', open: cast => host.postMessage(cast ? 'speed-open-cast' : 'speed-open') };

    // 在網站原本的貼上按鈕旁邊加按鈕。id = 按鈕代號，message = 傳給程式的訊息，text = 說明文字，more = 接在最後的補充，findDesc = 說明文字在哪裡
    const addCapture = ({ pasteId, id, message, text, more = '', findDesc }) => {
        const paste = document.getElementById(pasteId);
        if (!paste || document.getElementById(`btn-capture-${id}`)) return;
        const btn = document.createElement('button');
        btn.id = `btn-capture-${id}`;
        btn.className = 'calc-btn btn-orange';
        btn.textContent = '📷 截遊戲畫面';
        btn.addEventListener('click', () => host.postMessage(message));
        // 框過一次後會直接辨識，要改範圍時按這個；不常用，做成說明文字裡的小連結
        const pick = document.createElement('button');
        pick.id = id === 'drops' ? 'btn-capture-pick' : `btn-capture-${id}-pick`;
        pick.type = 'button';
        pick.textContent = '重新框選';
        pick.style.cssText = 'background:none;border:0;padding:0;margin:0;font:inherit;color:#64b5f6;text-decoration:underline;cursor:pointer;';
        pick.addEventListener('click', () => host.postMessage(`${message}-pick`));
        // 按鈕並排，放在原本貼上按鈕的位置
        const box = document.createElement('div');
        box.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:8px;';
        paste.replaceWith(box);
        box.append(btn, paste);
        // 沒選王、辨識中不能按，和貼上按鈕一致
        const sync = () => { btn.disabled = pick.disabled = paste.disabled; };
        new MutationObserver(sync).observe(paste, { attributes: true, attributeFilter: ['disabled'] });
        sync();
        const desc = findDesc(box);
        if (desc?.classList.contains('card-desc')) {
            desc.textContent = text;
            // 第二行：只框第一次，位置不對時從這裡改
            desc.append(document.createElement('br'), '第一次要框選範圍，之後會記住；位置不對時可以', pick, '。' + more);
        } else box.after(pick); // 找不到說明文字時也要按得到
        return box;
    };

    const setup = () => {
        const more = '也可以到「設定」→「其他快捷鍵」選按鍵，在遊戲裡直接截。';
        addCapture({
            pasteId: 'btn-paste-drops', id: 'drops', message: 'capture-sale',
            text: '先選賣家，在遊戲打開販售畫面，再按「截遊戲畫面」，物品和售價會自動填好。別人賣的物品再到該列改賣家。',
            more,
            findDesc: box => box.parentElement?.nextElementSibling,
        });
        const meter = addCapture({
            pasteId: 'btn-paste-meter', id: 'meter', message: 'capture-meter',
            text: '在遊戲停止狩獵測量器，按「＋」展開（看得到藍色的「每分鐘」），再按「截遊戲畫面」，時間、經驗和楓幣會自動填好。',
            more,
            findDesc: box => box.nextElementSibling,
        });
        // 兩個按鈕放在原本一個按鈕的寬度會太擠，改成上下兩排
        watchMeter();
        if (meter?.parentElement?.classList.contains('meter-bar')) meter.parentElement.style.gridTemplateColumns = '1fr';
    };
    // 測量器辨識完（辨識中貼上按鈕不能按，恢復時就是好了），告訴程式有沒有讀到經驗；按快捷鍵截的會發出提示音
    const watchMeter = () => {
        const paste = document.getElementById('btn-paste-meter');
        if (!paste) return;
        let busy = paste.disabled;
        new MutationObserver(() => {
            if (busy && !paste.disabled) host.postMessage(document.getElementById('meter-exp')?.value ? 'meter-ok' : 'meter-fail');
            busy = paste.disabled;
        }).observe(paste, { attributes: true, attributeFilter: ['disabled'] });
    };

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setup); else setup();

    // 程式傳來截好的圖（PNG 的 base64）：切到對應的分頁再貼上
    const targets = {
        'sale-image':  { page: 'money-split', tab: 'btn-tab-money', name: '貼上販售截圖' },
        'meter-image': { page: 'exp-calc',    tab: 'btn-tab-exp',   name: '貼上測量器截圖' },
    };
    host.addEventListener('message', e => {
        const notice = (id, msg) => {
            const el = document.getElementById(id);
            if (el) { el.innerText = msg ? `⚠️ ${msg}` : ''; el.style.display = msg ? 'block' : 'none'; }
        };
        // 快捷鍵截不到時，把原因留在頁面上，切回來就看得到
        if (e.data?.type === 'shot-notice') { notice(e.data.meter ? 'meter-notice' : 'paste-notice', e.data.text); return; }
        // 技能測速的結果交給裝備計算的 DPM 估算
        if (e.data?.type === 'speed') { window.dispatchEvent(new CustomEvent('skill-speed', { detail: { rate: e.data.rate, sec: e.data.sec, error: e.data.error } })); return; }
        // 把設定好的快捷鍵顯示在按鈕上
        if (e.data?.type === 'keys') {
            window.skillSpeed.key = e.data.speed || '';
            window.dispatchEvent(new CustomEvent('skill-speed-key'));
            for (const [id, key] of [['btn-capture-meter', e.data.meter], ['btn-capture-drops', e.data.sale]]) {
                const btn = document.getElementById(id);
                if (btn) btn.textContent = '📷 截遊戲畫面' + (key ? `（${key}）` : '');
            }
            return;
        }
        const to = targets[e.data?.type];
        if (!to) return;
        const bytes = Uint8Array.from(atob(e.data.png), c => c.charCodeAt(0));
        const data = new DataTransfer();
        data.items.add(new File([bytes], 'game.png', { type: 'image/png' }));
        if (!document.getElementById(to.page)?.classList.contains('active')) document.getElementById(to.tab)?.click();
        // 網站有處理貼上時會取消預設動作；沒人處理就提醒，不要默默沒反應
        const send = () => {
            if (document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })))
                alert(`網頁沒有收到截圖，請改用「${to.name}」。`);
        };
        const paste = document.getElementById('btn-paste-drops');
        if (e.data.type !== 'sale-image' || !e.data.byKey || !paste) { send(); return; }

        // 在遊戲裡按快捷鍵截販售畫面：人不在網頁前面，網站跳出的提醒改成留在頁面上，再回報程式發出提示音
        if (paste.disabled) { notice('paste-notice', '請先選擇王，再用快捷鍵截圖。'); host.postMessage('sale-fail'); return; }
        const realAlert = window.alert;
        let failed = false;
        window.alert = msg => { failed = true; notice('paste-notice', msg); };
        const done = () => { window.alert = realAlert; host.postMessage(failed ? 'sale-fail' : 'sale-ok'); };
        send();
        if (!paste.disabled) { done(); return; }
        // 辨識中貼上按鈕不能按，恢復時就是好了
        const watch = new MutationObserver(() => { if (!paste.disabled) { watch.disconnect(); done(); } });
        watch.observe(paste, { attributes: true, attributeFilter: ['disabled'] });
    });
})();
