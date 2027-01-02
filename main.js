// ==========================================================================
// 🔥 Firebase 初始化
// ==========================================================================
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.0.0/firebase-app.js";
import { getFirestore, doc, setDoc, getDoc, runTransaction } from "https://www.gstatic.com/firebasejs/10.0.0/firebase-firestore.js";

const firebaseConfig = {
    apiKey: "AIzaSyD1dONez4mPFyoQpIgxN0aSGCKYiUvbyxU",
    authDomain: "maplestar-tools.firebaseapp.com",
    projectId: "maplestar-tools",
    storageBucket: "maplestar-tools.firebasestorage.app",
    messagingSenderId: "109052078453",
    appId: "1:109052078453:web:31dd776acaed7ed0828b3c"
};

const app = initializeApp(firebaseConfig);
const db  = getFirestore(app);

// ==========================================================================
// 🤝 多人共用資料合併（避免多人同時使用時互相覆蓋）
// ==========================================================================
// 做法：記住「上次從雲端拿到的版本」(base)，儲存時用 transaction 讀取雲端最新版，
// 只把自己這邊的變更（目前畫面 vs base）套用上去，再寫回雲端。

const TX_OPTIONS = { maxAttempts: 10 }; // 多人同時存檔撞在一起時的重試次數（預設 5 次）
const cloneData = v => (v === undefined ? undefined : structuredClone(v));
const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

// 深層比較（不管物件 key 的順序，因為 Firestore 回傳的 key 順序可能不同）
function isSameData(a, b) {
    if (Object.is(a, b)) return true;
    if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => isSameData(v, b[i]));
    if (isPlainObject(a) && isPlainObject(b)) {
        const ka = Object.keys(a), kb = Object.keys(b);
        return ka.length === kb.length && ka.every(k => Object.hasOwn(b, k) && isSameData(a[k], b[k]));
    }
    return false;
}

// 陣列元素的識別：物件用 id，其他（例如王名稱字串）用內容本身
const itemKey = v => (isPlainObject(v) && v.id !== undefined ? 'id:' + v.id : 'v:' + JSON.stringify(v));

// 三方合併：base = 上次雲端版本，local = 自己的版本，remote = 雲端最新版本
// 兩邊改不同地方時都保留；改到同一個欄位時以 local（後儲存的人）為準
function mergeData(base, local, remote) {
    if (isSameData(local, base))   return cloneData(remote);
    if (isSameData(remote, base))  return cloneData(local);
    if (Array.isArray(local) && Array.isArray(remote)) return mergeArray(Array.isArray(base) ? base : [], local, remote);
    if (isPlainObject(local) && isPlainObject(remote)) {
        const b = isPlainObject(base) ? base : {};
        const out = {};
        new Set([...Object.keys(remote), ...Object.keys(local)]).forEach(k => {
            const v = mergeData(b[k], local[k], remote[k]);
            if (v !== undefined) out[k] = v;
        });
        return out;
    }
    return cloneData(local);
}

function mergeArray(base, local, remote) {
    const toMap = arr => new Map(arr.map(v => [itemKey(v), v]));
    const b = toMap(base), l = toMap(local), r = toMap(remote);
    // base 有、但其中一邊沒有 = 被那一邊刪除；base 沒有 = 新增的
    const keep = k => (b.has(k) ? l.has(k) && r.has(k) : true);
    // 自己有調整過順序就以自己的順序為主，否則以雲端順序為主
    const common  = arr => arr.map(itemKey).filter(k => b.has(k) && l.has(k));
    const reorder = !isSameData(common(base), common(local));
    const [main, other] = reorder ? [local, remote] : [remote, local];
    const keys = [...new Set(main.map(itemKey))].filter(keep);
    // 把另一邊新增的項目插到它原本前一項的後面（前面沒有項目就放最前面）
    let prev = null;
    [...new Set(other.map(itemKey))].forEach(k => {
        if (keep(k) && !keys.includes(k)) keys.splice(prev === null ? 0 : keys.indexOf(prev) + 1, 0, k);
        if (keys.includes(k)) prev = k;
    });
    return keys.map(k => {
        if (!l.has(k)) return cloneData(r.get(k));
        if (!r.has(k)) return cloneData(l.get(k));
        return mergeData(b.get(k), l.get(k), r.get(k));
    });
}

// 建立一份共用文件的讀寫器
// getLocal：回傳目前畫面上的資料；setLocal(data)：把合併後的資料套回畫面；normalize：整理雲端舊格式
function createSharedStore(docId, { getLocal, setLocal, normalize = d => d }) {
    const ref = doc(db, 'shared_data', docId);
    let base  = {};                  // 上次從雲端拿到的版本（還沒載入成功時是空的，此時只會「新增」，不會刪到雲端資料）
    let queue = Promise.resolve();   // 同一份文件的儲存依序執行

    async function load() {
        const snap = await getDoc(ref);
        const data = snap.exists() ? normalize(snap.data(), {}) : {};
        base = {};
        Object.keys(getLocal()).forEach(k => { if (data[k] !== undefined) base[k] = cloneData(data[k]); });
        setLocal(cloneData(base));
    }

    async function saveOnce() {
        const local  = cloneData(getLocal());
        const merged = await runTransaction(db, async (tx) => {
            const snap   = await tx.get(ref);
            const raw    = snap.exists() ? snap.data() : {};
            const remote = normalize(raw, base);
            const out    = {};
            Object.keys(local).forEach(k => { out[k] = mergeData(base[k], local[k], remote[k]); });
            tx.set(ref, { ...raw, ...out });
            return out;
        }, TX_OPTIONS);
        base = cloneData(merged);
        // 等待期間畫面可能又有新的變更，一起保留
        const cur = getLocal(), next = {};
        Object.keys(local).forEach(k => { next[k] = mergeData(local[k], cur[k], merged[k]); });
        if (!isSameData(next, cur)) setLocal(next);
    }

    function save() {
        const job = queue.then(saveOnce);
        queue = job.catch(() => {});
        return job;
    }

    return { load, save, getBase: () => cloneData(base) };
}

// ==========================================================================
// 🔐 管理員權限
// ==========================================================================
let adminKeycodes = [];
let isAdmin = false;

// 產生 6 位亂數字串，作為隊員唯一碼
function generateId() {
    return Math.random().toString(36).substring(2, 8);
}

// 把使用者輸入的文字放進 HTML 前一律先轉換，避免特殊字元破版或被當成程式碼執行
function escapeHtml(str) {
    return String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// 取得使用者當地的今天日期 YYYY-MM-DD（toISOString 是 UTC，台灣早上 8 點前會變成前一天）
function getTodayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// 檢查目前登入的 keycode 是否為管理員，並控制管理員按鈕顯示
function checkIsAdmin() {
    const kc = document.getElementById('userKeyCode')?.value.trim();
    isAdmin = adminKeycodes.includes(kc);
    const btn = document.getElementById('btn-admin-panel');
    if (btn) btn.style.display = isAdmin ? '' : 'none';
    updateMemberNameLock();
    // 管理員才顯示共用結算紀錄區塊
    const sharedSection = document.getElementById('shared-history-section');
    if (sharedSection) {
        sharedSection.style.display = isAdmin ? 'block' : 'none';
        if (isAdmin) loadSharedHistory();
    }
    // 分隊出團：管理員權限變動時重新渲染（切換編輯/唯讀狀態）
    renderPartyPlans();
    // 比值計算：管理員權限變動時重新渲染（顯示/隱藏 ✏️ ✕ 與新增按鈕）
    renderRatioCoins();
}

// ==========================================================================
// 🌐 全域狀態
// ==========================================================================
let saveTimer            = null;
let lastSavedData        = null;
let loadedKeycode        = null;   // 已成功載入雲端設定的代碼；沒載入過的代碼不自動存檔，避免蓋掉雲端
let lastCloudUpdated     = null;   // 這台最後一次看到的雲端設定版本（lastUpdated），補存時用來判斷雲端有沒有被別台改過
let savingSettings       = null;   // 正在存到雲端的設定內容（避免離開網頁時同樣內容重複送出）
let members              = [];     // [{ id, name, checked, ratio }]
let bossList             = [];     // 王名稱陣列
let bossItemMap          = {};     // { 王名稱: [物品名稱, ...] }
let itemAliases          = {};     // 截圖上的名稱對應到清單物品 { 截圖名稱: 物品名稱 }（共用雲端，例如各職業武器都對應到「武器」）
let defaultSellerId      = '';     // 本次賣家：新增（賣出）的掉落物自動帶入，記在個人設定
let dropRows             = [];     // 掉落物表格資料
let snowRows             = [];     // 雪花消耗表格資料
let extraCostRows        = [];     // 額外花費表格資料
let extraCostItems       = [];     // 自訂額外花費項目清單（共用雲端）
let settlementHistory    = [];     // 歷史結算紀錄
let lastSettlementResult = null;   // 最後一次結算結果（用於儲存）
let currentHistoryIndex  = -1;     // 目前查看的歷史紀錄索引（-1 = 新紀錄）

// ==========================================================================
// 🚀 初始化
// ==========================================================================
window.addEventListener('DOMContentLoaded', async () => {
    setLoggedOut();
    initEquip(); // 先建立裝備計算的欄位，還原個人設定時才填得進去
    restoreLastTab();
    document.getElementById('desktop-download').hidden = !!window.chrome?.webview; // 已經在桌面版裡就不用顯示下載

    // 從 localStorage 還原個人設定
    const localData = localStorage.getItem('maple_tool_data');
    if (localData) {
        try {
            fillValues(JSON.parse(localData));
            updateSyncUI('synced');
        }
        catch (e) { console.error("本地資料還原失敗", e); }
    }

    // 從 localStorage 還原歷史紀錄
    const localHistory = localStorage.getItem('maple_settlement_history');
    if (localHistory) {
        try { settlementHistory = JSON.parse(localHistory); renderHistorySelect(); }
        catch (e) { console.error("歷史紀錄還原失敗", e); }
    }

    // 預設結算日期為今天
    const dateEl = document.getElementById('settlement-date');
    if (dateEl) dateEl.value = getTodayStr();

    updateDynamicPrices();

    // 同步里程匯率到掉落物標題旁的輸入框
    const mileageVal = document.getElementById('moneyToMileage')?.value;
    if (mileageVal) document.getElementById('moneyToMileage2').value = mileageVal;

    // 還原自動載入 checkbox 狀態
    const autoLoadEl = document.getElementById('autoLoad');
    if (autoLoadEl) {
        autoLoadEl.checked = localStorage.getItem('maple_auto_load') === 'true';
        autoLoadEl.addEventListener('change', () => {
            localStorage.setItem('maple_auto_load', autoLoadEl.checked);
        });
    }

    // 先綁定按鈕，不等雲端；會用到共用名單的區塊，載入完才能操作，避免改到一半被載入的資料蓋掉
    const moneyEl = document.getElementById('money-split');
    const cloudEl = document.querySelector('.cloud-box');
    moneyEl.inert = cloudEl.inert = true;
    bindEvents();
    // 四份共用資料同時載入；全部載完才能登入（管理員登入後可以編輯出團與比值）
    await Promise.all([
        // 名單載入後才還原上次還沒儲存的登記，選單才對得上
        loadSharedData().finally(() => {
            try { if (restoreDraft()) showToast('📝 已還原上次還沒儲存的登記'); }
            catch (e) { console.error("登記草稿還原失敗：", e); }
            moneyEl.inert = false;
        }),
        initExpRecords(),
        loadPartyPlans(),
        loadRatioItems(),
    ]);
    cloudEl.inert = false;

    // 自動載入：有勾選 + 有 keycode 才執行
    const shouldAutoLoad = localStorage.getItem('maple_auto_load') === 'true';
    const kcEl = document.getElementById('userKeyCode');
    if (shouldAutoLoad && kcEl?.value.trim()) {
        showAutoLoadStatus('載入中...');
        loadFromCloud(true).catch(() => {
            showAutoLoadStatus('⚠️ 自動載入失敗，使用本地資料');
        });
    }
});

// 點視窗外面關閉：按下和放開都在外面才算，避免反白文字時滑鼠拖到外面放開就關掉
function closeOnBackdropClick(id, close) {
    const overlay = document.getElementById(id);
    let downOutside = false;
    overlay.addEventListener('mousedown', (e) => { downOutside = e.target === overlay; });
    overlay.addEventListener('click', (e) => { if (downOutside && e.target === overlay) close(); });
}

// ==========================================================================
// 🎯 事件綁定
// ==========================================================================
function bindEvents() {
    // 分頁切換
    document.getElementById('btn-tab-home').addEventListener('click',  () => switchTab('home'));
    document.getElementById('btn-tab-money').addEventListener('click', () => switchTab('money-split'));
    document.getElementById('btn-tab-equip').addEventListener('click', () => switchTab('equip-calc'));
    document.getElementById('btn-tab-exp').addEventListener('click',   () => switchTab('exp-calc'));
    document.getElementById('btn-tab-party').addEventListener('click', () => switchTab('party-plan'));
    document.getElementById('btn-tab-ratio').addEventListener('click', () => switchTab('ratio-calc'));
    initToTopButton();

    // 雲端同步
    document.getElementById('btn-load-cloud').addEventListener('click', () => loadFromCloud(false));
    document.getElementById('btn-manual-sync').addEventListener('click', () => saveAllToCloud(true));

    // 折疊開關
    document.getElementById('btn-toggle-settings').addEventListener('click',   (e) => toggleSection(e.currentTarget, 'settings-section'));
    document.getElementById('btn-toggle-member').addEventListener('click',     (e) => toggleSection(e.currentTarget, 'member-section'));
    document.getElementById('btn-toggle-drops').addEventListener('click',      (e) => toggleSection(e.currentTarget, 'drops-section'));
    document.getElementById('btn-toggle-settlement').addEventListener('click', (e) => toggleSection(e.currentTarget, 'settlement-section'));

    // 隊員表格
    document.getElementById('btn-add-member').addEventListener('click', addMember);
    document.getElementById('btn-save-members').addEventListener('click', saveMembersToCloud);
    document.getElementById('member-grid').addEventListener('change', onMemberTableChange);
    document.getElementById('member-grid').addEventListener('click',  onMemberTableClick);

    // 王選擇（多選下拉，事件由 renderBossSelect 內部綁定）
    // 點擊外部關閉多選下拉
    document.addEventListener('click', (e) => {
        const dropdown = document.getElementById('boss-dropdown');
        const display  = document.getElementById('boss-select-display');
        if (dropdown && !dropdown.contains(e.target) && !display?.contains(e.target)) {
            dropdown.style.display = 'none';
        }
    });

    // ES module 內的函式掛到 window，讓 HTML onclick 可以呼叫
    window.toggleBossDropdown = toggleBossDropdown;
    window.handleAddNewBoss   = handleAddNewBoss;

    // 掉落物表格
    document.getElementById('btn-add-drop-sell').addEventListener('click', () => addDropRow('sell'));
    document.getElementById('btn-add-drop-self').addEventListener('click', () => addDropRow('self'));
    document.getElementById('btn-clear-drops').addEventListener('click', clearDrops);
    // 本次賣家、貼上販售截圖（按鈕或 Ctrl+V 都可以）
    document.getElementById('default-seller').addEventListener('change', onDefaultSellerChange);
    document.getElementById('btn-paste-drops').addEventListener('click', pasteDropsFromClipboard);
    document.addEventListener('paste', onPasteDropsShortcut);
    document.getElementById('drops-table-body').addEventListener('change', onDropTableChange);
    document.getElementById('drops-table-body').addEventListener('click',  onDropTableClick);

    // 雪花表格
    document.getElementById('btn-add-snow').addEventListener('click', addSnowRow);
    document.getElementById('snow-table-body').addEventListener('change', onSnowTableChange);
    document.getElementById('snow-table-body').addEventListener('click',  onSnowTableClick);

    // 額外花費
    document.getElementById('btn-add-extra-cost').addEventListener('click', addExtraCostRow);
    document.getElementById('extra-cost-table-body').addEventListener('change', onExtraCostTableChange);
    document.getElementById('extra-cost-table-body').addEventListener('click',  onExtraCostTableClick);

    // 里程匯率同步（掉落物標題旁的輸入框 ↔ 基礎設定）
    document.getElementById('moneyToMileage2').addEventListener('input', (e) => {
        document.getElementById('moneyToMileage').value = e.target.value;
        updateDynamicPrices();
        recalcAllRows();
    });
    document.getElementById('moneyToMileage').addEventListener('input', (e) => {
        document.getElementById('moneyToMileage2').value = e.target.value;
        updateDynamicPrices();
        recalcAllRows();
    });
    // 方塊價格會影響付款建議，變動後要重新結算
    ['cubeFancyPrice', 'cubeSuspiciousPrice'].forEach(id => {
        document.getElementById(id).addEventListener('input', invalidateSettlement);
    });

    // 結算
    document.getElementById('btn-settle').addEventListener('click', executeSettlement);
    document.getElementById('btn-save-record').addEventListener('click', saveSettlementRecord);
    document.getElementById('btn-delete-record').addEventListener('click', deleteHistoryRecord);
    document.getElementById('btn-toggle-shared-history').addEventListener('click', (e) => toggleSection(e.currentTarget, 'shared-history-content'));
    document.getElementById('shared-history-check-all').addEventListener('change', (e) => toggleAllShared(e.target.checked));
    document.getElementById('btn-merge-payments').addEventListener('click', mergePayments);
    document.getElementById('btn-settle-clear').addEventListener('click', settleAndClear);
    // 分紅複製圖片
    document.getElementById('btn-copy-settlement-image').addEventListener('click', copySettlementImage);
    document.getElementById('btn-copy-merged-image').addEventListener('click', copyMergedPaymentImage);
    document.getElementById('history-select').addEventListener('change', loadHistoryRecord);
    document.getElementById('btn-back-draft').addEventListener('click', () => { if (restoreDraft()) showToast('📝 已回到未完成的登記'); });
    document.getElementById('settlement-date').addEventListener('change', scheduleDraft);
    // 關掉或重新整理前，把剛改的草稿存起來
    window.addEventListener('pagehide', () => {
        // 游標還在分紅的欄位裡：先離開欄位，最後打的數字才會算進去
        if (document.activeElement?.closest?.('#money-split')) document.activeElement.blur();
        flushDraft();
    });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushDraft(); });

    // 經驗計算
    document.getElementById('btn-toggle-rest').addEventListener('click', (e) => toggleSection(e.currentTarget, 'rest-section'));
    document.getElementById('btnCalcRest').addEventListener('click', calculateRestExp);
    document.getElementById('btn-toggle-exp').addEventListener('click',  (e) => toggleSection(e.currentTarget, 'exp-section'));

    // 框選與截圖按鈕（經驗）
    document.getElementById('btn-capture-select').addEventListener('click', () => startCaptureSelect('exp'));
    document.getElementById('btn-preview-exp').addEventListener('click', () => takePreviewShot('exp'));

    // 框選與截圖按鈕（楓幣）
    document.getElementById('btn-capture-select-meso').addEventListener('click', () => startCaptureSelect('meso'));
    document.getElementById('btn-preview-meso').addEventListener('click', () => takePreviewShot('meso'));

    // 同時截楓幣勾選：控制右欄啟用/停用、截圖預覽格、輸入框、結果列
    document.getElementById('meso-enabled').addEventListener('change', onMesoEnabledChange);

    // 截圖預覽展開/收合
    document.getElementById('btn-toggle-screenshots').addEventListener('click', () => {
        const area = document.getElementById('screenshots-preview');
        const btn  = document.getElementById('btn-toggle-screenshots');
        const open = area.style.display === 'block';
        area.style.display = open ? 'none' : 'block';
        btn.innerText = open ? '查看截圖預覽 ▼' : '收起截圖預覽 ▲';
    });

    document.getElementById('btn-start-timer').addEventListener('click', startExpTimer);
    document.getElementById('btn-stop-timer').addEventListener('click',  () => stopExpTimer(false)); // 手動停止
    document.getElementById('btn-calc-exp').addEventListener('click',    () => calculateExpResult()); // 不直接傳函式，否則 click 事件會被當成 silent 參數而不跳提示
    document.getElementById('btn-ocr').addEventListener('click', parseScreenshots);
    document.getElementById('btn-recapture-end').addEventListener('click', recaptureEnd);

    // 監聽解析數值輸入框，有值時不讓重新解析（避免覆蓋手動修改）
    ['ocr-start-val','ocr-end-val','ocr-start-val-meso','ocr-end-val-meso'].forEach(id => {
        document.getElementById(id).addEventListener('input', updateOcrBtnState);
    });

    // 狩獵測量器：貼上截圖（按鈕或 Ctrl+V 都可以），改數值時立即重算
    document.getElementById('btn-paste-meter').addEventListener('click', pasteMeterFromClipboard);
    document.addEventListener('paste', onPasteMeterShortcut);
    ['meter-hour','meter-min','meter-sec','meter-exp','meter-meso'].forEach(id => {
        document.getElementById(id).addEventListener('input', () => { showMeterNotice(''); calculateMeterResult(); });
    });

    // 經驗值獲得量只記在這台電腦；改了之後立即更新基礎經驗
    const rateInput = document.getElementById('exp-rate');
    rateInput.value = localStorage.getItem('maple_exp_rate') || '';
    rateInput.addEventListener('input', () => { localStorage.setItem('maple_exp_rate', rateInput.value); renderExpBase(); });
    document.getElementById('bonus-rest').addEventListener('change', renderExpBase);

    // 計時截圖展開/收合
    document.getElementById('btn-toggle-timer').addEventListener('click', () => {
        const panel = document.getElementById('timer-panel');
        const open  = panel.style.display !== 'none';
        panel.style.display = open ? 'none' : 'block';
        document.getElementById('btn-toggle-timer').innerText = open ? '⏱ 計時截圖 ▼' : '⏱ 計時截圖 ▲';
        expandSection('exp-section');
    });

    // 計時選項按鈕
    document.querySelectorAll('.timer-opt').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.timer-opt').forEach(b => {
                b.classList.remove('btn-blue','active-timer');
                b.classList.add('btn-gray');
            });
            btn.classList.remove('btn-gray');
            btn.classList.add('btn-blue','active-timer');
            selectedMinutes = parseInt(btn.dataset.minutes);
        });
    });

    // keycode 輸入時重新渲染王下拉與物品下拉
    document.getElementById('userKeyCode').addEventListener('input', () => {
        renderBossSelect();
        renderAllDropItemSelects();
    });

    // 任何輸入變動觸發自動儲存（排除 keycode 欄位）
    document.addEventListener('input', (e) => {
        if ((e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') && e.target.id !== 'userKeyCode') {
            triggerAutoSave();
        }
    });

    // 隊員勾選/比例是在 change 事件才更新，更新後再檢查一次要不要存
    document.getElementById('member-grid').addEventListener('change', triggerAutoSave);

    // 離開網頁時，把還沒存的個人設定存到雲端
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushSettingsOnLeave(); });
    window.addEventListener('pagehide', flushSettingsOnLeave);

    // 管理員設定 Modal
    document.getElementById('btn-admin-panel')?.addEventListener('click', openAdminPanel);
    document.getElementById('btn-close-admin-panel')?.addEventListener('click', closeAdminPanel);
    closeOnBackdropClick('modal-admin-panel', closeAdminPanel);
    document.getElementById('btn-add-admin')?.addEventListener('click', addAdminKeycode);
    document.getElementById('modal-boss-filter')?.addEventListener('change', renderModalItemList);
    // 勾選掉落物視窗（一隻王一次勾選多個物品）
    document.getElementById('btn-pick-drops').addEventListener('click', openPickDropsModal);
    document.getElementById('pick-drops-copy').addEventListener('change', copyDropsFromBoss);
    document.getElementById('pick-drops-list').addEventListener('change', updatePickDropsCount);
    document.getElementById('btn-pick-drops-save').addEventListener('click', savePickDropsModal);
    document.getElementById('btn-pick-drops-cancel').addEventListener('click', closePickDropsModal);
    closeOnBackdropClick('modal-pick-drops', closePickDropsModal);
    // 套用順序到其他王視窗
    document.getElementById('btn-apply-order').addEventListener('click', openApplyOrderModal);
    document.getElementById('btn-apply-order-all').addEventListener('click', () => toggleAllChecks('apply-order-list'));
    document.getElementById('btn-apply-order-save').addEventListener('click', saveApplyOrderModal);
    document.getElementById('btn-apply-order-cancel').addEventListener('click', closeApplyOrderModal);
    closeOnBackdropClick('modal-apply-order', closeApplyOrderModal);
    // 新增／修改掉落物視窗
    document.getElementById('btn-drop-item-new').addEventListener('click', () => openDropItemModal());
    document.getElementById('btn-drop-item-all').addEventListener('click', () => toggleAllChecks('drop-item-bosses'));
    document.getElementById('btn-drop-item-save').addEventListener('click', saveDropItemModal);
    document.getElementById('btn-drop-item-cancel').addEventListener('click', closeDropItemModal);
    closeOnBackdropClick('modal-drop-item', closeDropItemModal);

    // 常用 buff
    document.getElementById('btn-buff-new').addEventListener('click', () => openBuffModal());
    document.getElementById('modal-buff-list').addEventListener('click', onBuffListClick);
    document.getElementById('btn-buff-save').addEventListener('click', saveBuffModal);
    document.getElementById('btn-buff-cancel').addEventListener('click', closeBuffModal);
    closeOnBackdropClick('modal-buff', closeBuffModal);

    // 管理員 Modal 分頁切換
    document.querySelectorAll('.admin-tab-btn').forEach(btn => {
        btn.addEventListener('click', () => switchAdminTab(btn.dataset.tab));
    });

    // 分隊出團
    document.getElementById('btn-add-party-plan').addEventListener('click', addPartyPlan);
    document.getElementById('btn-copy-party-image').addEventListener('click', copyPartyPlanImage);
    const partyList = document.getElementById('party-plan-list');
    partyList.addEventListener('input', onPartyPlanListInput);
    partyList.addEventListener('click', onPartyPlanListClick);
    // 離開輸入框後，補上打字期間先延後的重繪（稍等一下，避免按鈕點到一半被重繪）
    partyList.addEventListener('focusout', () => setTimeout(() => { if (partyNeedsRender) refreshPartyPlans(); }, 300));
    partyList.addEventListener('dragstart', (e) => {
        if (e.target.closest('.party-boss')) onPartyBossDragStart(e);
        else if (e.target.closest('.party-card')) onPartyCardDragStart(e);
    });
    partyList.addEventListener('dragend', (e) => {
        if (e.target.closest('.party-boss')) onPartyBossDragEnd(e);
        else if (e.target.closest('.party-card')) onPartyCardDragEnd(e);
    });
    partyList.addEventListener('dragover', (e) => {
        if (e.target.closest('.party-boss')) onPartyBossDragOver(e);
        else if (e.target.closest('.party-card')) onPartyCardDragOver(e);
    });
    partyList.addEventListener('drop', (e) => {
        if (e.target.closest('.party-boss')) onPartyBossDrop(e);
        else if (e.target.closest('.party-card')) onPartyCardDrop(e);
    });

    // 比值計算
    document.getElementById('btn-toggle-ratio-coin').addEventListener('click', (e) => toggleSection(e.currentTarget, 'ratio-coin-section'));
    document.getElementById('btn-add-ratio-coin').addEventListener('click', () => openRatioModal(null));
    const ratioGrid = document.getElementById('ratio-coin-grid');
    ratioGrid.addEventListener('input', onRatioGridInput);
    ratioGrid.addEventListener('click', onRatioGridClick);
    ratioGrid.addEventListener('dragstart', onRatioDragStart);
    ratioGrid.addEventListener('dragover', onRatioDragOver);
    ratioGrid.addEventListener('drop', onRatioDrop);
    ratioGrid.addEventListener('dragend', onRatioDragEnd);
    // 視窗裡的硬幣數只能輸入數字、最多 3 位
    document.getElementById('ratio-modal-coins').addEventListener('input', (e) => {
        e.target.value = e.target.value.replace(/\D/g, '').slice(0, 3);
    });
    document.getElementById('btn-ratio-modal-save').addEventListener('click', saveRatioModal);
    document.getElementById('btn-ratio-modal-cancel').addEventListener('click', closeRatioModal);
    closeOnBackdropClick('modal-ratio-item', closeRatioModal);
    ['ratio-modal-name', 'ratio-modal-coins'].forEach(id => {
        document.getElementById(id).addEventListener('keydown', (e) => {
            if (e.key === 'Enter') saveRatioModal();
        });
    });
}

// ==========================================================================
// 🗂️ 分頁切換
// ==========================================================================
const LAST_TAB_KEY = 'maple_last_tab';

// 重新整理後回到原本的分頁（只在同一個瀏覽器分頁有效，重新開網頁還是從首頁開始）
function restoreLastTab() {
    const last = sessionStorage.getItem(LAST_TAB_KEY);
    if (last && document.getElementById(last)?.classList.contains('tab-content')) switchTab(last);
}

function switchTab(tabId) {
    sessionStorage.setItem(LAST_TAB_KEY, tabId);
    document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    document.getElementById(tabId).classList.add('active');
    const map = { home: 'btn-tab-home', 'money-split': 'btn-tab-money', 'equip-calc': 'btn-tab-equip', 'exp-calc': 'btn-tab-exp', 'party-plan': 'btn-tab-party', 'ratio-calc': 'btn-tab-ratio' };
    if (map[tabId]) document.getElementById(map[tabId]).classList.add('active');
}

// 右下角「回到最上面」按鈕：往下捲超過 300 像素才出現
function initToTopButton() {
    const btn = document.getElementById('btn-to-top');
    const update = () => btn.classList.toggle('show', window.scrollY > 300);
    window.addEventListener('scroll', update, { passive: true });
    btn.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
    update();
}

// ==========================================================================
// 📂 折疊開關
// ==========================================================================
function toggleSection(headerEl, sectionId) {
    const content = document.getElementById(sectionId);
    if (!content) return;
    // 優先找有 id 的箭頭 span（避免標題列有多個 span 時找錯）
    // 共用結算紀錄的 id 是 -content 結尾，也要換掉，否則會找到內容本身，把整個卡片清掉
    const arrowId = sectionId.replace(/-(section|content)$/, '-toggle-arrow');
    const span = document.getElementById(arrowId) || headerEl.querySelector('span');
    if (content.style.maxHeight === '0px') {
        content.style.maxHeight = content.scrollHeight + 1000 + "px";
        if (span) span.innerText = '▲';
    } else {
        content.style.maxHeight = '0px';
        if (span) span.innerText = '▼';
    }
}

function expandSection(sectionId) {
    const el = document.getElementById(sectionId);
    if (el && el.style.maxHeight !== '0px') el.style.maxHeight = el.scrollHeight + 1000 + "px";
}

// ==========================================================================
// ☁️ 雲端同步
// ==========================================================================
function setLoggedIn(kc) {
    document.getElementById('display-keycode').innerText = kc;
    document.getElementById('btn-manual-sync').disabled = false;
}

function setLoggedOut() {
    document.getElementById('display-keycode').innerText = '無';
    document.getElementById('btn-manual-sync').disabled = true;
}

function updateSyncUI(status, message = '') {
    const dot  = document.getElementById('sync-dot');
    const text = document.getElementById('sync-status-text');
    const s = { synced: ['#4caf50','已同步'], pending: ['#ff9800','同步中...'], error: ['#f44336','同步失敗'] };
    if (dot  && s[status]) dot.style.backgroundColor = s[status][0];
    if (text && s[status]) text.innerText = message || s[status][1];
}

// 「尚未同步」標記：設定有修改但還沒確認存到雲端，關掉網頁後下次自動載入時補存
// 內容 { kc, base, sent }：base = 修改前的雲端版本，sent = 已送出但還沒確認成功的版本
const UNSYNCED_KEY = 'maple_unsynced_settings';

function readLocalJson(key) {
    try { return JSON.parse(localStorage.getItem(key)); }
    catch (e) { return null; }
}

function markUnsynced(kc, sent) {
    const old = readLocalJson(UNSYNCED_KEY);
    const keepSent = old?.kc === kc ? old.sent : null;
    localStorage.setItem(UNSYNCED_KEY, JSON.stringify({ kc, base: lastCloudUpdated, sent: sent || keepSent || null }));
}

function clearUnsynced() { localStorage.removeItem(UNSYNCED_KEY); }

// 目前畫面上要存的個人設定（隊員名單沒載入成功時不含勾選與比例，否則會清掉雲端的）
function getSettingsData() {
    const data = getFormValues();
    if (members.length > 0) data.memberSettings = buildMemberSettings();
    return data;
}

// 內容和上次存的是否相同（只比對這次要存的欄位；雲端可能多了更新時間、已刪除隊員的舊設定）
function isSettingsSaved(data, saved) {
    if (!saved) return false;
    return Object.keys(data).every(k => (k === 'memberSettings'
        ? Object.keys(data[k]).every(id => isSameData(data[k][id], saved[k]?.[id]))
        : isSameData(data[k], saved[k])));
}

function triggerAutoSave() {
    updateDynamicPrices();
    const cur = getSettingsData();
    // 隊員名單還沒載入時，保留瀏覽器裡原本的勾選與比例
    const local = cur.memberSettings ? cur : { ...cur, memberSettings: readLocalJson('maple_tool_data')?.memberSettings || {} };
    localStorage.setItem('maple_tool_data', JSON.stringify(local));
    const kc = document.getElementById('userKeyCode')?.value.trim();
    clearTimeout(saveTimer);
    if (kc && kc !== loadedKeycode) {
        // 這個代碼還沒載入過：不自動存檔，否則會用目前畫面蓋掉雲端設定
        updateSyncUI('pending', '尚未載入設定');
    } else if (kc) {
        // 內容沒變就不存（例如在分隊出團打字、改了又改回來）；正在存檔時等存完再判斷
        if (!savingSettings && isSettingsSaved(cur, lastSavedData)) {
            clearUnsynced();
            updateSyncUI('synced');
            return;
        }
        markUnsynced(kc);
        updateSyncUI('pending');
        saveTimer = setTimeout(() => saveAllToCloud(false), 15000);
    }
}

// 切換分頁、縮小或關閉網頁時，有還沒存的修改就馬上存（關閉時可能來不及，下次自動載入會補存）
function flushSettingsOnLeave() {
    const kc = document.getElementById('userKeyCode')?.value.trim();
    if (!kc || kc !== loadedKeycode || readLocalJson(UNSYNCED_KEY)?.kc !== kc) return;
    if (savingSettings && isSettingsSaved(getSettingsData(), savingSettings)) return; // 同樣內容已經在存了
    saveAllToCloud(false, true);
}

// quiet = true：失敗時不跳視窗（離開網頁時用），標記會留著等下次補存
async function saveAllToCloud(isManual = false, quiet = false) {
    const kc = document.getElementById('userKeyCode')?.value.trim();
    if (!kc) { if (isManual) alert("請先輸入代碼！"); return; }
    if (kc !== loadedKeycode) {
        if (isManual) alert("請先到首頁按「📥 載入設定」，再進行同步，避免覆蓋雲端上的設定！");
        return;
    }
    clearTimeout(saveTimer);
    const data = getSettingsData();
    // 自動存檔：內容沒變就不寫入雲端，節省寫入次數
    if (!isManual && !savingSettings && isSettingsSaved(data, lastSavedData)) {
        clearUnsynced();
        updateSyncUI('synced');
        return;
    }
    updateSyncUI('pending', isManual ? '同步中...' : '自動同步...');
    data.lastUpdated = new Date().toISOString();
    savingSettings = data;
    try {
        markUnsynced(kc, data.lastUpdated);
        await setDoc(doc(db, "player_data", kc), data, { merge: true });
        if (kc !== loadedKeycode) return; // 存檔期間已載入別的代碼，不動新代碼的狀態
        lastSavedData    = cloneData(data);
        lastCloudUpdated = data.lastUpdated;
        setLoggedIn(kc);
        const cur = getSettingsData();
        if (isSettingsSaved(cur, data)) {
            // 隊員名單沒載入成功時，沿用瀏覽器裡原本的勾選與比例
            localStorage.setItem('maple_tool_data', JSON.stringify({ memberSettings: readLocalJson('maple_tool_data')?.memberSettings || {}, ...data }));
            clearUnsynced();
            updateSyncUI('synced');
        } else {
            // 存檔期間又有新的修改：保留標記，等下一次自動存檔
            markUnsynced(kc);
            updateSyncUI('pending');
        }
        if (isManual) showToast("💾 手動同步成功");
    } catch (e) {
        updateSyncUI('error', '同步失敗');
        if (!quiet) alert("❌ 儲存失敗：" + e.message);
    } finally {
        if (savingSettings === data) savingSettings = null;
    }
}

function buildMemberSettings() {
    const settings = {};
    members.forEach(m => {
        if (m.id) settings[m.id] = { checked: m.checked, ratio: m.ratio };
    });
    return settings;
}

function showAutoLoadStatus(msg) {
    showToast(msg);
}

async function loadFromCloud(silent = false) {
    const kc = document.getElementById('userKeyCode')?.value.trim();
    if (!kc) { if (!silent) alert('請先輸入代碼！'); return; }
    try {
        // 設定與歷史紀錄都讀取成功才套用，避免只載入一半
        const [snap, histSnap] = await Promise.all([
            getDoc(doc(db, "player_data", kc)),
            getDoc(doc(db, "player_history", kc)),
        ]);
        // 讀取期間代碼被改掉就不套用
        if (document.getElementById('userKeyCode')?.value.trim() !== kc) return;

        if (!snap.exists()) {
            const newData = getFormValues();
            newData.lastUpdated    = new Date().toISOString();
            newData.memberSettings = buildMemberSettings();
            await setDoc(doc(db, "player_data", kc), newData, { merge: false });
            // 雲端可能已有歷史紀錄（例如之前沒載入就儲存過結算），合併而不是覆蓋
            const localHistory = settlementHistory;
            settlementHistory = histSnap.exists() ? (histSnap.data().history || []) : [];
            if (localHistory.length > 0) {
                settlementHistory = await updatePlayerHistory(kc, list => {
                    const extra = localHistory.filter(r => !list.some(x => isSameRecord(x, r)));
                    return sortHistory([...list, ...extra]).slice(0, 100);
                });
            }
            currentHistoryIndex = -1;
            localStorage.setItem('maple_settlement_history', JSON.stringify(settlementHistory));
            renderHistorySelect();
            loadedKeycode = kc;
            lastSavedData = JSON.parse(JSON.stringify(newData));
            lastCloudUpdated = newData.lastUpdated;
            clearTimeout(saveTimer);
            clearUnsynced();
            localStorage.setItem('maple_tool_data', JSON.stringify(newData));
            updateSyncUI('synced');
            setLoggedIn(kc);
            renderBossSelect();
            renderAllDropItemSelects();
            checkIsAdmin();
            if (!silent) alert("✅ 已建立新帳號！");
            else showAutoLoadStatus('✅ 已建立新帳號');
            return;
        }

        const cloudData = snap.data();
        let data = cloudData;
        // 自動載入時，如果上次關掉網頁前有修改沒存到雲端，而且雲端之後沒被別台改過，就保留這台的修改並補存
        const unsynced  = readLocalJson(UNSYNCED_KEY);
        const localData = readLocalJson('maple_tool_data');
        const cloudVer  = cloudData.lastUpdated || null;
        const resume    = silent && unsynced?.kc === kc && localData?.userKeyCode?.trim() === kc
            && (cloudVer === (unsynced.base || null) || cloudVer === unsynced.sent);
        if (resume) {
            data = { ...cloudData, ...localData, lastUpdated: cloudVer,
                memberSettings: { ...cloudData.memberSettings, ...localData.memberSettings } };
        }
        fillValues(data);

        // 自動載入時正在登記的話，參加的人和比例照草稿，不換成雲端的
        flushDraft();
        const draft = silent && draftActive ? readDraft() : null;
        const memberSettings = { ...data.memberSettings, ...draft?.members };
        members = members.map(m => ({
            id:      m.id,
            name:    m.name,
            checked: memberSettings[m.id]?.checked ?? false,
            ratio:   memberSettings[m.id]?.ratio   ?? 1
        }));
        renderMembers();

        localStorage.setItem('maple_tool_data', JSON.stringify(data));
        lastSavedData = cloneData(cloudData); // 以雲端實際內容為準，補存時才知道哪裡不同
        lastCloudUpdated = cloudVer;
        clearTimeout(saveTimer);
        if (!resume) clearUnsynced();
        updateSyncUI('synced');
        setLoggedIn(kc);
        // 載入的匯率同步到掉落物標題旁的輸入框，並重算已登記的成本
        document.getElementById('moneyToMileage2').value = document.getElementById('moneyToMileage').value;
        updateDynamicPrices();
        recalcAllRows();

        loadedKeycode = kc;
        currentHistoryIndex = -1;
        settlementHistory = histSnap.exists() ? (histSnap.data().history || []) : [];
        localStorage.setItem('maple_settlement_history', JSON.stringify(settlementHistory));
        renderHistorySelect();

        renderBossSelect();
        renderAllDropItemSelects();
        checkIsAdmin();

        if (!silent) alert("📥 設定讀取成功！");
        else showAutoLoadStatus('✅ 自動載入成功');
        if (resume) saveAllToCloud(false, true); // 補存上次沒存到的修改（內容相同時不會寫入）
    } catch (e) {
        if (!silent) alert("讀取失敗：" + e.message);
        else showAutoLoadStatus('⚠️ 自動載入失敗，使用本地資料');
        throw e;
    }
}

// ==========================================================================
// 📋 表單資料
// ==========================================================================
function getFormValues() {
    const ids = [
        'userKeyCode',
        'moneyToMileage','cubeFancyPrice','cubeSuspiciousPrice',
        ...EQ_SAVE_IDS,
        'record-level','record-job',
    ];
    const data = {};
    ids.forEach(id => { const el = document.getElementById(id); if (el) data[id] = el.value; });

    const checkedFee = document.querySelector('input[name="defaultFee"]:checked');
    if (checkedFee) data.defaultFee = checkedFee.value;
    data.defaultSeller = defaultSellerId; // 存選過的人，不讀選單（那個人這次沒勾選參加時，選單會是空白）

    // checkbox 狀態：含楓幣勾選、休息獎勵加成勾選
    ['meso-enabled','bonus-rest'].forEach(id => {
        const el = document.getElementById(id);
        if (el) data[id] = el.checked;
    });

    return data;
}

function fillValues(obj) {
    for (const key in obj) {
        const el = document.getElementById(key);
        if (!el) continue;
        if (typeof obj[key] === 'boolean') {
            el.checked = obj[key];
            // 還原楓幣勾選狀態時同步 UI
            if (key === 'meso-enabled') {
                captureWithMeso = obj[key];
                applyMesoEnabledUI(obj[key]);
            }
        } else if (typeof obj[key] !== 'object') {
            el.value = obj[key];
        }
    }
    if (obj.defaultFee !== undefined) {
        const radio = document.getElementById(`defaultFee${obj.defaultFee}`);
        if (radio) radio.checked = true;
    }
    renderExpBase(); // 還原休息獎勵勾選後，更新已算出的基礎經驗
    // 本次賣家（隊員名單載入後會再更新一次選單）
    if (typeof obj.defaultSeller === 'string') { defaultSellerId = obj.defaultSeller; refreshSellerOptions(); }
    // 裝備計算：換成載入的角色（填到一半的「更新角色」會關掉，避免填到別的角色）
    if (obj['eq-chars']) eqRestoreChars();
    else { if (!eqIsDrafting()) eqEditing = false; renderEquip(); }
}

let toastTimer = null;
function showToast(msg) {
    const t = document.getElementById("toast");
    // 先取消上一則的計時，避免新訊息被提早關掉
    if (t) { t.textContent = msg; t.style.display = "block"; clearTimeout(toastTimer); toastTimer = setTimeout(() => t.style.display = "none", 3000); }
}

// ==========================================================================
// 💰 動態價格計算
// ==========================================================================
function updateDynamicPrices() {
    const r = parseFloat(document.getElementById('moneyToMileage')?.value) || 300; // 預設 300（原 700）
    const toWan = m => ((m / r) * 100).toFixed(1); // 基準：100萬楓幣 = r 里程
    const el = id => document.getElementById(id);
    if (el('priceFancy'))    el('priceFancy').innerText    = toWan(3900);
    if (el('pricePlatinum')) el('pricePlatinum').innerText = toWan(7100);
    if (el('priceSnow'))     el('priceSnow').innerText     = toWan(3500 / 11);
    // 瞬移石：單買單用，里程200
    if (el('priceTeleport')) el('priceTeleport').innerText = toWan(200);
    // 護身符：單買單用，里程250（2026-12 改版前為一次買13個、里程3000）
    if (el('priceCharm'))    el('priceCharm').innerText    = toWan(250);
    // 原地復活術：單買單用，里程340（2026-12 改版前為一次買13個、里程4300）
    if (el('priceRevive'))   el('priceRevive').innerText   = toWan(340);
}

function getPrices() {
    const r = parseFloat(document.getElementById('moneyToMileage')?.value) || 300; // 預設 300（原 700）
    const toWan = m => (m / r) * 100; // 基準：100萬楓幣 = r 里程
    return {
        fancy:          toWan(3900),
        platinum:       toWan(7100),
        snow:           toWan(3500 / 11),
        teleport:       toWan(200),
        charm:          toWan(250),  // 護身符單個里程（原 3000 / 13）
        revive:         toWan(340),  // 原地復活術單個里程（原 4300 / 13）
        cubeFancy:      parseFloat(document.getElementById('cubeFancyPrice')?.value)      || 0,
        cubeSuspicious: parseFloat(document.getElementById('cubeSuspiciousPrice')?.value) || 0
    };
}

// 匯率變動後，重算所有已登記的剪刀、雪花成本
function recalcAllRows() {
    if (dropRows.length === 0 && snowRows.length === 0 && extraCostRows.length === 0) return;
    dropRows.forEach((_, i) => recalcDropRow(i));
    snowRows.forEach((_, i) => recalcSnowRow(i));
    extraCostRows.forEach((_, i) => recalcExtraCostRow(i));
    invalidateSettlement();
}

// 結算後內容有變動：舊的結算結果作廢，必須重新結算才能儲存（避免明細與結果對不上）
function invalidateSettlement() {
    scheduleDraft(); // 每個會改到登記內容的地方都會經過這裡
    if (!lastSettlementResult) return;
    lastSettlementResult = null;
    document.getElementById('btn-save-record').disabled = true;
    document.getElementById('settlement-detail').style.display = 'none';
    showToast('⚠️ 內容已變更，請重新執行結算');
}

// ==========================================================================
// 👥 隊員管理
// ==========================================================================
// 整理隊員資料：舊資料可能只有名稱字串（沒有 id），已知名稱沿用原本的 id，否則產生新的
function normalizeTeamData(d, base) {
    const known = base.members || [];
    const list  = (d.members || d.memberNames || []).map(m => {
        const name = (typeof m === 'object' ? m.name : m) || '';
        const id   = (typeof m === 'object' ? m.id : null) || known.find(k => k.name === name)?.id || generateId();
        return { id, name };
    });
    return { ...d, members: list };
}

// 隊員、王、掉落物、管理員、額外花費項目都在同一份文件
const teamStore = createSharedStore('team_data', {
    normalize: normalizeTeamData,
    getLocal: () => ({
        members: members.filter(m => m.name.trim() !== '').map(m => ({ id: m.id, name: m.name })),
        bossList, bossItemMap, adminKeycodes, extraCostItems, itemAliases,
    }),
    setLocal: (d) => {
        const localData = localStorage.getItem('maple_tool_data');
        const memberSettings = localData ? (JSON.parse(localData).memberSettings || {}) : {};
        const old    = members;
        const blanks = old.filter(m => m.name.trim() === ''); // 還沒填名稱的新隊員列保留在最後
        members = (d.members || []).map(({ id, name }) => {
            const cur = old.find(m => m.id === id) || memberSettings[id];
            return { id, name, checked: cur?.checked ?? false, ratio: cur?.ratio ?? 1 };
        }).concat(blanks);
        bossList       = d.bossList       || [];
        bossItemMap    = d.bossItemMap    || {};
        adminKeycodes  = d.adminKeycodes  || [];
        extraCostItems = d.extraCostItems || [];
        itemAliases    = d.itemAliases    || {};
        renderTeamData();
    },
});

// 共用名單變動後，重新整理所有會用到的畫面
function renderTeamData() {
    renderMembers();
    renderBossSelect();
    renderAllDropItemSelects();
    document.querySelectorAll('.extra-item').forEach(sel => { sel.innerHTML = buildExtraItemOptions(sel.value); });
    renderModalAdminList();
    renderModalMemberList();
    renderModalBossList();
    renderModalBossFilter();
    renderModalItemList();
    renderModalExtraItemList();
}

// 常用 buff 和隊員名單在同一份文件，但分開讀寫：存失敗時不會影響其他名單
let buffPresets = null; // 管理員改過的清單；null = 還沒改過，用程式裡的預設（DPM_PRESETS）
let buffPresetsReady = false; // 已成功讀過雲端，才能修改
const buffStore = createSharedStore('team_data', {
    getLocal: () => ({ buffPresets }),
    setLocal: (d) => {
        buffPresets = Array.isArray(d.buffPresets) ? d.buffPresets.filter(x => x && x.id && x.n) : null;
        dpmPresetsChanged();
    },
});
const getBuffPresets = () => buffPresets || DPM_PRESETS;

async function loadSharedData() {
    buffStore.load().then(() => { buffPresetsReady = true; dpmPresetsChanged(); }).catch(e => console.error('常用 buff 讀取失敗：', e));
    try {
        await teamStore.load();
    } catch (e) {
        console.error("共用資料讀取失敗：", e);
        showToast('⚠️ 共用名單載入失敗，請重新整理頁面');
        renderTeamData();
    }
}

async function saveMembersToCloud() {
    const kc = document.getElementById('userKeyCode').value.trim();
    if (!kc) { alert("🔒 尚未登入代碼，無法同步！"); return; }
    try {
        await teamStore.save();
        updateMemberNameLock(); // 剛存進名單的也鎖定
        await saveAllToCloud(false);
        alert("✅ 共用名單已同步至雲端！");
    } catch (e) { alert("同步失敗：" + e.message); }
}

function addMember() {
    members.push({ id: generateId(), name: "", ratio: 1, checked: false });
    renderMembers();
}

function removeMember(i) { members.splice(i, 1); renderMembers(); }
function updateMemberData(i, field, val) { if (members[i]) members[i][field] = val; }

function onMemberTableChange(e) {
    const i = e.target.dataset.index;
    if (e.target.classList.contains('mem-check') || e.target.classList.contains('mem-ratio')) invalidateSettlement();
    if (e.target.classList.contains('mem-check'))  { members[i].checked = e.target.checked; refreshSellerOptions(); refreshSnowUserOptions(); refreshExtraCostUserOptions(); }
    if (e.target.classList.contains('mem-name'))   updateMemberData(i, 'name',  e.target.value);
    if (e.target.classList.contains('mem-ratio'))  updateMemberData(i, 'ratio', parseFloat(e.target.value));
}

function onMemberTableClick(e) { if (e.target.classList.contains('mem-del')) removeMember(e.target.dataset.index); }

function renderMembers() {
    const grid = document.getElementById('member-grid');
    if (!grid) return;
    grid.innerHTML = '';
    members.forEach((m, i) => {
        const cell = document.createElement('div');
        cell.className = 'member-cell';
        cell.innerHTML = `
            <input type="checkbox" class="mem-check" data-index="${i}" ${m.checked ? 'checked' : ''}>
            <input type="hidden" class="mem-id" data-index="${i}" value="${escapeHtml(m.id)}">
            <input type="text" value="${escapeHtml(m.name)}" class="cloud-input mem-name" data-index="${i}" placeholder="名稱...">
            <input type="number" value="${escapeHtml(m.ratio)}" class="cloud-input mem-ratio" data-index="${i}">
        `;
        grid.appendChild(cell);
    });
    updateMemberNameLock();
    refreshSellerOptions();
    refreshSnowUserOptions();
    refreshExtraCostUserOptions();
}

// 已經在雲端名單上的隊員，只有管理員可以改名；剛新增、還沒儲存的都可以改
function updateMemberNameLock() {
    const saved = new Set((teamStore.getBase().members || []).map(m => m.id));
    document.querySelectorAll('#member-grid .mem-name').forEach(el => {
        el.readOnly = !isAdmin && saved.has(members[el.dataset.index]?.id);
        el.title    = el.readOnly ? '只有管理員可以改名' : '';
    });
}

function getActiveMembers() {
    return members.filter(m => m.checked && m.name.trim() !== '');
}

function getMemberNameById(id, fallbackName = '') {
    const found = members.find(m => m.id === id);
    return found ? found.name : (fallbackName || id);
}

// ==========================================================================
// 👑 王選擇（多選）
// ==========================================================================
let selectedBosses = []; // 目前已勾選的王名稱陣列

// 取得目前已選擇的王（陣列）
function getSelectedBosses() {
    return selectedBosses;
}

// 切換多選下拉顯示/隱藏
function toggleBossDropdown() {
    const dd = document.getElementById('boss-dropdown');
    if (dd) dd.style.display = dd.style.display === 'none' ? 'block' : 'none';
}

// 更新多選下拉的顯示文字
function updateBossSelectLabel() {
    const label = document.getElementById('boss-select-label');
    if (!label) return;
    if (selectedBosses.length === 0) {
        label.style.color = '#666';
        label.innerText   = '— 選擇王 —';
    } else {
        label.style.color = '#e0e0e0';
        const text = selectedBosses.join('、');
        label.innerText = text.length > 30 ? text.substring(0, 30) + '...' : text;
    }
}

// 勾選/取消王時的處理
function onBossCheckChange(bossName, checked) {
    const prevSelected = [...selectedBosses];
    if (checked) {
        if (!selectedBosses.includes(bossName)) selectedBosses.push(bossName);
    } else {
        selectedBosses = selectedBosses.filter(b => b !== bossName);
    }
    // 加選王不影響已登記的內容，只有取消王才要清空；但結算結果要重算
    if (checked) invalidateSettlement();
    // 取消王時，有掉落物就確認是否清空
    else if (dropRows.length > 0 || snowRows.length > 0) {
        if (confirm("取消王將清空掉落物與雪花清單，是否繼續？")) {
            dropRows = []; snowRows = [];
            showPasteNotice('');
            document.getElementById('drops-table-body').innerHTML = '';
            document.getElementById('snow-table-body').innerHTML  = '';
            resetSettlementUI();
        } else {
            // 還原選擇
            selectedBosses = prevSelected;
            const cb = document.querySelector(`#boss-checkbox-list input[data-boss="${CSS.escape(bossName)}"]`);
            if (cb) cb.checked = !checked;
            return;
        }
    }
    updateBossSelectLabel();
    updateDropButtons();
    renderAllDropItemSelects();
    scheduleDraft();
}

function updateDropButtons() {
    const hasBoss = selectedBosses.length > 0;
    ['btn-paste-drops','btn-add-drop-sell','btn-add-drop-self','btn-add-snow','btn-add-extra-cost'].forEach(id => {
        const btn = document.getElementById(id);
        if (btn) btn.disabled = !hasBoss || (id === 'btn-paste-drops' && pasteBusy); // 辨識中不能重複按
    });
}

// 渲染多選下拉的 checkbox 清單
function renderBossSelect() {
    const list = document.getElementById('boss-checkbox-list');
    const addNew = document.getElementById('boss-add-new');
    if (!list) return;

    const kc = document.getElementById('userKeyCode')?.value.trim();
    if (addNew) addNew.style.display = kc ? 'block' : 'none';

    // 舊紀錄的王已改名或刪除時，仍列出當時的名稱（重新儲存才不會變成「未知」）
    const bosses = [...bossList, ...selectedBosses.filter(b => !bossList.includes(b))];
    if (bosses.length === 0) {
        list.innerHTML = '<div style="padding:10px;font-size:13px;color:#666;">尚無王名單</div>';
        updateDropButtons();
        return;
    }

    list.innerHTML = bosses.map(boss => `
        <label style="display:flex;align-items:center;gap:8px;padding:8px 12px;cursor:pointer;font-size:13px;color:#e0e0e0;" onmouseover="this.style.background='#333'" onmouseout="this.style.background=''">
            <input type="checkbox" data-boss="${escapeHtml(boss)}" ${selectedBosses.includes(boss) ? 'checked' : ''} style="width:14px;height:14px;cursor:pointer;">
            ${escapeHtml(boss)}${bossList.includes(boss) ? '' : '（舊名稱）'}
        </label>
    `).join('');

    list.querySelectorAll('input[type="checkbox"]').forEach(cb => {
        cb.addEventListener('change', () => onBossCheckChange(cb.dataset.boss, cb.checked));
    });

    updateBossSelectLabel();
    updateDropButtons();
}

// 新增王（從多選下拉的「＋ 新增王...」觸發）
async function handleAddNewBoss() {
    const name = prompt('請輸入新的王名稱：');
    if (!name || !name.trim()) return;
    const trimmed = name.trim();
    if (bossList.includes(trimmed)) { alert(`「${trimmed}」已存在！`); return; }
    bossList.push(trimmed);
    if (!(await saveSharedLists())) return;
    renderBossSelect();
    // 自動勾選新增的王
    onBossCheckChange(trimmed, true);
    const cb = document.querySelector(`#boss-checkbox-list input[data-boss="${CSS.escape(trimmed)}"]`);
    if (cb) cb.checked = true;
    updateDropButtons();
}

// ==========================================================================
// 📦 掉落物名稱下拉
// ==========================================================================

// 取得所有已勾選王的掉落物（合併去重）
function getCurrentBossItems() {
    const allItems = [];
    selectedBosses.forEach(boss => {
        (bossItemMap[boss] || []).forEach(item => {
            if (!allItems.includes(item)) allItems.push(item);
        });
    });
    return allItems;
}

function buildItemOptions(selected = '') {
    const kc    = document.getElementById('userKeyCode')?.value.trim();
    const items = getCurrentBossItems();
    let html = '<option value="">— 選擇物品 —</option>';
    // 舊紀錄的物品已改名或刪除時，選單仍保留當時的名稱
    if (selected && !items.includes(selected)) html += `<option value="${escapeHtml(selected)}" selected>${escapeHtml(selected)}</option>`;
    items.forEach(item => { html += `<option value="${escapeHtml(item)}" ${selected === item ? 'selected' : ''}>${escapeHtml(item)}</option>`; });
    if (kc) html += `<option value="__add_new__">＋ 新增物品...</option>`;
    return html;
}

function renderAllDropItemSelects() {
    document.querySelectorAll('.drop-item').forEach(sel => {
        const cur = (sel.value === '__add_new__') ? '' : sel.value;
        sel.innerHTML = buildItemOptions(cur);
    });
}

async function handleAddNew(type, selectEl) {
    if (type === 'boss') { handleAddNewBoss(); selectEl.value = ''; return; }
    // 物品
    const row  = dropRows[parseInt(selectEl.dataset.index)];
    const name = prompt('請輸入新的物品名稱：', row?.ocrName || ''); // 截圖來的先填好截圖上的名稱
    if (!name || !name.trim()) { selectEl.value = row?.item || ''; return; } // 取消時還原成原本選的物品
    const trimmed = name.trim();
    // 新物品加到所有已勾選的王
    selectedBosses.filter(b => bossList.includes(b)).forEach(boss => {
        if (!bossItemMap[boss]) bossItemMap[boss] = [];
        if (!bossItemMap[boss].includes(trimmed)) bossItemMap[boss].push(trimmed);
    });
    if (!(await saveSharedLists())) return;
    renderAllDropItemSelects();
    selectEl.value = trimmed;
    const idx = parseInt(selectEl.dataset.index);
    if (!isNaN(idx) && dropRows[idx]) { dropRows[idx].item = trimmed; learnItemAlias(idx); scheduleDraft(); }
    updateDropButtons();
}

// 儲存共用名單，成功回傳 true；失敗時還原成上次雲端的內容並提示，回傳 false
async function saveSharedLists() {
    const kc = document.getElementById('userKeyCode')?.value.trim();
    try {
        if (!kc) throw new Error('請先輸入代碼');
        await teamStore.save();
        return true;
    } catch (e) {
        console.error("名單儲存失敗：", e);
        const base = teamStore.getBase();
        bossList       = base.bossList       || [];
        bossItemMap    = base.bossItemMap    || {};
        adminKeycodes  = base.adminKeycodes  || [];
        extraCostItems = base.extraCostItems || [];
        itemAliases    = base.itemAliases    || {};
        renderTeamData();
        alert('❌ 儲存失敗，變更未生效：' + e.message);
        return false;
    }
}

// ==========================================================================
// 📦 掉落物表格
// ==========================================================================
function onDropTableChange(e) {
    const i = parseInt(e.target.dataset.index);
    if (isNaN(i) || !dropRows[i]) return;
    invalidateSettlement();
    if (e.target.classList.contains('drop-item')) {
        if (e.target.value === '__add_new__') { handleAddNew('item', e.target); return; }
        dropRows[i].item = e.target.value;
        learnItemAlias(i); // 截圖來的物品：記住這次的選擇
    }
    if (e.target.classList.contains('drop-price'))   { dropRows[i].price   = parseFloat(e.target.value) || 0; dropRows[i].priceUnread = false; e.target.classList.remove('drop-check'); recalcDropRow(i); }
    if (e.target.classList.contains('drop-fee'))     { dropRows[i].fee     = parseFloat(e.target.value) || 0; recalcDropRow(i); }
    if (e.target.classList.contains('drop-scissor')) { dropRows[i].scissor = e.target.value;                  recalcDropRow(i); }
    if (e.target.classList.contains('drop-seller'))  {
        const selectedId = e.target.value;
        const member = members.find(m => m.id === selectedId);
        dropRows[i].seller = member ? { id: member.id, name: member.name } : null;
        dropRows[i].sellerAuto = false;
    }
}

function onDropTableClick(e) { if (e.target.classList.contains('drop-del')) removeDropRow(parseInt(e.target.dataset.index)); }

function addDropRow(type) {
    const i = dropRows.length;
    const defaultFee = parseInt(document.querySelector('input[name="defaultFee"]:checked')?.value ?? 6);
    invalidateSettlement();
    dropRows.push({ type, item: '', price: 0, fee: type === 'sell' ? defaultFee : 0, scissor: 'none', seller: type === 'sell' ? getDefaultSeller() : null, sellerAuto: type === 'sell', net: 0 });
    appendDropRow(i);
    expandSection('drops-section');
}

function appendDropRow(i) {
    const row    = dropRows[i];
    const isSell = row.type === 'sell';
    const sellerId = row.seller?.id || '';
    const tr     = document.createElement('tr');
    tr.id = `drop-row-${i}`;
    tr.style.borderBottom = '1px solid #2a2a2a';
    tr.innerHTML = `
        <td style="padding:6px 4px;vertical-align:top;">
            <select class="cloud-input drop-item ${row.ocrName && !row.item ? 'drop-check' : ''}" data-index="${i}" style="font-size:13px;padding:6px 8px;">
                ${buildItemOptions(row.item)}
            </select>
            ${row.ocrName ? `<div class="drop-ocr-name">截圖：${escapeHtml(row.ocrName)}</div>` : ''}
        </td>
        <td style="padding:6px 4px;vertical-align:top;">
            <input type="number" class="cloud-input drop-price ${row.priceUnread ? 'drop-check' : ''}" data-index="${i}"
                value="${escapeHtml(row.price || '')}" placeholder="0" style="font-size:13px;padding:6px 8px;">
        </td>
        <td style="padding:6px 4px;vertical-align:top;">
            <select class="cloud-input drop-fee ${isSell ? '' : 'field-disabled'}" data-index="${i}" style="font-size:13px;padding:6px 8px;" ${isSell ? '' : 'disabled'}>
                <option value="0" ${row.fee==0?'selected':''}>0%</option>
                <option value="3" ${row.fee==3?'selected':''}>3%</option>
                <option value="6" ${row.fee==6||(row.fee==null&&isSell)?'selected':''}>6%</option>
            </select>
        </td>
        <td style="padding:6px 4px;vertical-align:top;">
            <select class="cloud-input drop-scissor ${isSell ? '' : 'field-disabled'}" data-index="${i}" style="font-size:13px;padding:6px 8px;" ${isSell ? '' : 'disabled'}>
                <option value="none" ${!row.scissor||row.scissor==='none'?'selected':''}>無</option>
                <option value="fancy" ${row.scissor==='fancy'?'selected':''}>神奇</option>
                <option value="platinum" ${row.scissor==='platinum'?'selected':''}>白金</option>
            </select>
        </td>
        <td style="padding:6px 4px;vertical-align:top;">
            <select class="cloud-input drop-seller" data-index="${i}" style="font-size:13px;padding:6px 8px;">
                ${buildSellerOptions(sellerId)}
            </select>
        </td>
        <td style="padding:6px 4px;text-align:right;vertical-align:top;">
            <span class="drop-net" id="drop-net-${i}" style="color:${isSell?'#64b5f6':'#b39ddb'};font-weight:bold;font-size:13px;white-space:nowrap;">${row.net!=null?row.net.toFixed(1)+'萬':'—'}</span>
        </td>
        <td style="padding:6px 4px;text-align:center;vertical-align:top;">
            <button class="del-btn drop-del" data-index="${i}">✕</button>
        </td>
    `;
    document.getElementById('drops-table-body').appendChild(tr);
}

function recalcDropRow(i) {
    const row = dropRows[i], p = getPrices();
    let net = row.price;
    if (row.type === 'sell') {
        net = row.price * (1 - row.fee / 100);
        if (row.scissor === 'fancy')    net -= p.fancy;
        if (row.scissor === 'platinum') net -= p.platinum;
    }
    net = Math.round(net * 10) / 10;
    dropRows[i].net = net;
    const el = document.getElementById(`drop-net-${i}`);
    if (el) el.innerText = net.toFixed(1) + '萬';
}

function removeDropRow(i) { dropRows.splice(i, 1); invalidateSettlement(); rerenderDropTable(); }

function rerenderDropTable() {
    document.getElementById('drops-table-body').innerHTML = '';
    const temp = [...dropRows]; dropRows = [];
    temp.forEach((row, i) => { dropRows.push(row); appendDropRow(i); });
}

function refreshSellerOptions() {
    const defEl = document.getElementById('default-seller');
    if (defEl) defEl.innerHTML = buildSellerOptions(defaultSellerId);
    document.querySelectorAll('.drop-seller').forEach(sel => { sel.innerHTML = buildSellerOptions(dropRows[sel.dataset.index]?.seller?.id); }); // 以登記資料為準，隊員重新勾選後會自動選回
}

function buildSellerOptions(selectedId = '') {
    const active = getActiveMembers();
    let html = '<option value="">— 選擇 —</option>';
    active.forEach(m => { html += `<option value="${escapeHtml(m.id)}" ${selectedId === m.id ? 'selected' : ''}>${escapeHtml(m.name)}</option>`; });
    return html;
}

// ==========================================================================
// 👤 本次賣家
// ==========================================================================
// 取得本次賣家（沒選、或沒有勾選參加時回傳 null）
function getDefaultSeller() {
    const m = getActiveMembers().find(x => x.id === defaultSellerId);
    return m ? { id: m.id, name: m.name } : null;
}

// 更換本次賣家：只更新還沒選賣家、或自動帶入（sellerAuto）的列，個別改過的人和自用的不動
function onDefaultSellerChange(e) {
    defaultSellerId = e.target.value;
    const seller = getDefaultSeller();
    let changed = false;
    dropRows.forEach(row => {
        if (row.type !== 'sell' || (row.seller && !row.sellerAuto)) return;
        row.seller = seller ? { ...seller } : null;
        row.sellerAuto = true;
        changed = true;
    });
    if (changed) invalidateSettlement();
    refreshSellerOptions();
    triggerAutoSave();
}

// ==========================================================================
// 📋 貼上販售截圖（自動新增掉落物）
// ==========================================================================
let pasteBusy = false; // 辨識中，避免重複貼上

// 辨識服務常把繁體字讀成同一個字的其他寫法（日文、簡體、異體），比對時視為相同；只放同一個字，不要放只是長得像的字
// 每組最後一個是清單用的字，前面是可能讀到的寫法；清單新增物品後又有字對不上時，加在這裡
const CHAR_VARIANTS = Object.fromEntries((
    '撃击擊 秘祕 轴軸 巻卷 银銀 潜潛 备備 剑剣劍 块塊 坠墜 梦夢 宠寵 ' +
    '师師 币幣 徴徵 书書 枫楓 残殘 尔爾 兽獣獸 产産產 盗盜 砕碎 级級 ' +
    '药薬藥 装裝 贼賊 赋賦 遗遺 錬鍊 项項 头頭 饰飾 闘鬥 黒黑 龙竜龍'
).split(' ').flatMap(g => [...g.slice(0, -1)].map(c => [c, g.at(-1)])));
const CHAR_VARIANTS_RE = new RegExp(`[${Object.keys(CHAR_VARIANTS).join('')}]`, 'g');

// 名稱比對用：去掉空白、全形英數轉半形、不同寫法的字統一
const normalizeItemName = str => String(str ?? '').normalize('NFKC').replace(/\s+/g, '').replace(CHAR_VARIANTS_RE, c => CHAR_VARIANTS[c]);

// 找出 itemAliases 裡和 key 相同的名稱（以前記的可能是「撃」「秘」這種寫法，所以兩邊都要轉換再比）
const findAliasKeys = key => Object.keys(itemAliases).filter(k => normalizeItemName(k) === key);

// 「1億2,000萬5000」→ 以萬為單位的數字
function parseWanText(str) {
    const m = str.replace(/,/g, '').match(/^(?:(\d+)億)?(?:(\d+)萬)?(\d+)?$/);
    return m ? (Number(m[1]) || 0) * 10000 + (Number(m[2]) || 0) + (Number(m[3]) || 0) / 10000 : 0;
}

// 把販售畫面的辨識文字拆成一項一項：[{ name, price(萬), priceUnread }]
// 每項由上到下是：日期／完整價格 → 物品名稱／銷售完畢 → (保管到期)／(幾萬)，同一行的左右順序不固定
// 所以用最下面那行當分界：看過括號那行之後，又出現其他文字就是下一項
function parseSaleText(text) {
    const tokens = String(text ?? '').normalize('NFKC')
        .replace(/\(?\s*保管到期\s*:?\s*\d{4}-\d{2}-\d{2}\s*\)?/g, ' §E ')
        .replace(/\(\s*([\d,]*[億萬][\d,億萬]*)\s*\)/g, ' §W$1 ')
        .replace(/(銷售完畢|領取款項)/g, ' $1 ')
        .replace(/\d{4}-\d{2}-\d{2}/g, ' ')
        .split(/\s+/).filter(Boolean);

    const blocks = [];
    let cur = null;
    tokens.forEach(t => {
        const isBottom = t === '§E' || t.startsWith('§W');
        if (!cur || (cur.bottom && !isBottom)) { cur = { bottom: false, sold: false, prices: [], wans: [], names: [] }; blocks.push(cur); }
        if (isBottom) { cur.bottom = true; if (t !== '§E') cur.wans.push(parseWanText(t.slice(2))); }
        else if (t === '銷售完畢' || t === '領取款項') cur.sold = true;
        else if (/^\d{1,3}(,\d{3})+$/.test(t)) cur.prices.push(Number(t.replace(/,/g, '')) / 10000);
        else cur.names.push(t);
    });

    return blocks.filter(b => b.sold).map(b => {
        // 圖示有時會被認成一兩個字的雜訊（例如 PG），有較長的文字時就去掉
        const long = b.names.filter(n => n.length > 2);
        const name = (long.length ? long : b.names).join(' ');
        // 完整價格要和括號裡的萬數相符才採用，讀不清楚就留空讓使用者填，避免算錯錢
        const ok = b.prices.length === 1 && b.wans.length <= 1 && (b.wans.length === 0 || Math.abs(b.prices[0] - b.wans[0]) < 1);
        return { name, price: ok ? b.prices[0] : 0, priceUnread: !ok };
    });
}

// 截圖名稱 → 清單上的物品：先看以前選過的對應，再看有沒有同名的；都沒有就回傳空字串讓使用者選
function matchDropItem(ocrName) {
    const items = getCurrentBossItems();
    const key   = normalizeItemName(ocrName);
    if (!key) return '';
    const alias = findAliasKeys(key).map(k => itemAliases[k]).find(v => items.includes(v));
    if (alias) return alias;
    return items.find(item => normalizeItemName(item) === key) || '';
}

// 記住使用者替截圖名稱選的物品，並套用到其他同名、還沒選的列；存到共用雲端讓全隊共用
function learnItemAlias(i) {
    const row = dropRows[i];
    const key = normalizeItemName(row?.ocrName);
    if (!key) return;
    if (row.item) {
        dropRows.forEach(r => { if (!r.item && normalizeItemName(r.ocrName) === key) r.item = row.item; });
        const before = JSON.stringify(itemAliases);
        // 和截圖同名的不用記；以前記過別的（包含其他寫法）就刪掉
        const same = normalizeItemName(row.item) === key;
        findAliasKeys(key).forEach(k => { if (same || k !== key) delete itemAliases[k]; });
        if (!same) itemAliases[key] = row.item;
        if (before !== JSON.stringify(itemAliases)) saveItemAliases();
    }
    rerenderDropTable();
}

async function saveItemAliases() {
    // 沒登入代碼時只在這次使用中有效
    if (!document.getElementById('userKeyCode')?.value.trim()) return;
    try { await teamStore.save(); }
    catch (e) {
        console.error("名稱對應儲存失敗：", e);
        showToast('⚠️ 物品名稱對應沒有存到雲端，下次可能要再選一次');
    }
}

// 從剪貼簿拿圖片，拿不到時跳出原因並回傳 null（團隊分紅與狩獵測量器共用）
async function readClipboardImage(emptyMsg) {
    if (!navigator.clipboard?.read) { alert('這個瀏覽器不支援按鈕貼上，請改按 Ctrl + V。'); return null; }
    try {
        for (const item of await navigator.clipboard.read()) {
            const type = item.types.find(t => t.startsWith('image/'));
            if (type) return await item.getType(type);
        }
    } catch (e) {
        console.error("讀取剪貼簿失敗：", e);
        alert('無法讀取剪貼簿。請允許瀏覽器使用剪貼簿，或改按 Ctrl + V。');
        return null;
    }
    alert(emptyMsg);
    return null;
}

// 按「貼上截圖」：從剪貼簿拿圖片
async function pasteDropsFromClipboard() {
    if (pasteBusy) return;
    const blob = await readClipboardImage('剪貼簿裡沒有圖片！\n請先按 Win + Shift + S 框選遊戲的販售畫面。');
    if (blob) importDropsFromImage(blob);
}

// Ctrl+V：只在團隊分紅分頁、剪貼簿是圖片時處理，貼文字不受影響
function onPasteDropsShortcut(e) {
    if (!document.getElementById('money-split').classList.contains('active')) return;
    const file = [...(e.clipboardData?.files || [])].find(f => f.type.startsWith('image/'));
    if (!file) return;
    e.preventDefault();
    if (selectedBosses.length === 0) { alert('請先選擇王，再貼上截圖！'); return; }
    importDropsFromImage(file);
}

// 辨識服務的錯誤 → 給使用者看的說明（quota exceeded、OCR timeout 是 Worker 回傳的固定文字）
function getOcrErrorText(error) {
    const reason = getOcrErrorReason(error);
    if (error === 'quota exceeded') return `${reason}，請稍後再試，或手動新增。`;
    if (error === 'OCR timeout')    return `${reason}，請再試一次，或手動新增。`;
    return `${reason}，請手動新增。`;
}

// 失敗原因（經驗計算與團隊分紅共用）
function getOcrErrorReason(error) {
    if (error === 'quota exceeded') return '辨識次數已用完';
    if (error === 'OCR timeout')    return '辨識逾時';
    return '辨識服務暫時無法使用';
}

async function importDropsFromImage(blob) {
    if (pasteBusy) return;
    const btn = document.getElementById('btn-paste-drops');
    const btnText = btn.innerText;
    pasteBusy = true;
    showPasteNotice(''); // 清掉上一次的提醒
    btn.innerText = '⏳ 辨識中...';
    updateDropButtons();
    try {
        const bitmap = await createImageBitmap(blob);
        const canvas = document.createElement('canvas');
        canvas.width  = bitmap.width;
        canvas.height = bitmap.height;
        canvas.getContext('2d').drawImage(bitmap, 0, 0);
        const data  = await requestOcr(canvas);
        if (typeof data.text !== 'string') throw new Error(data.error || 'no text'); // 服務出錯時沒有 text，不要當成「找不到物品」
        const sales = parseSaleText(data.text);
        if (sales.length === 0) {
            console.log('販售截圖辨識結果：', data);
            alert('截圖裡找不到「銷售完畢」的物品，請重新框選，要包含物品名稱、銷售完畢和價格。');
            return;
        }
        addSoldDrops(sales);
    } catch (e) {
        console.error("販售截圖辨識失敗：", e);
        alert('❌ ' + getOcrErrorText(e.message));
    } finally {
        pasteBusy = false;
        btn.innerText = btnText;
        updateDropButtons();
    }
}

// 清單的這一列是不是截圖裡的這筆（名稱和價格都相同）
function isSameSale(row, name, item, price) {
    if (row.type !== 'sell') return false;
    // 從截圖加入的列比截圖名稱（不同武器都對應到「武器」，只比物品會誤判）；手動新增的列比物品
    const sameName = row.ocrName ? normalizeItemName(row.ocrName) === normalizeItemName(name) : !!item && row.item === item;
    // 改過價格的列，截圖原本的價格也算相同
    return sameName && [row.price, row.ocrPrice].some(p => Math.abs(p - price) < 0.00005);
}

// 挑出清單裡還沒有的。按筆數比：清單有 1 筆、截圖有 2 筆相同的，就只略過 1 筆；價格沒讀出來的無法判斷，一律加入
function splitDuplicateSales(sales) {
    const rest = [...dropRows], fresh = [], skipped = [];
    sales.forEach(sale => {
        const item = matchDropItem(sale.name);
        const at   = sale.priceUnread || !sale.name ? -1 : rest.findIndex(row => isSameSale(row, sale.name, item, sale.price));
        if (at < 0) { fresh.push(sale); return; }
        rest.splice(at, 1); // 清單的一列只能抵一筆
        skipped.push({ name: item || sale.name, price: sale.price });
    });
    return { fresh, skipped };
}

// 略過重複時的提醒，留在按鈕下方到下次貼圖；空字串 = 清除
function showPasteNotice(msg) {
    const el = document.getElementById('paste-notice');
    el.textContent = msg;
    el.style.display = msg ? 'block' : 'none';
}

// 把辨識出來的物品加到掉落物清單（截圖價格是扣手續費前，手續費照預設）；已經在清單內的略過
function addSoldDrops(allSales) {
    const { fresh: sales, skipped } = splitDuplicateSales(allSales);
    showPasteNotice(skipped.length === 0 ? '' :
        `⚠️ 已加入 ${sales.length} 筆，略過 ${skipped.length} 筆已在清單內：${skipped.map(s => `${s.name}（${s.price} 萬）`).join('、')}。如果是另外賣出的，請手動新增。`);
    if (sales.length === 0) { showToast(`⚠️ ${skipped.length} 筆都已在清單內，沒有重複加入`); return; }
    invalidateSettlement();
    const fee = parseInt(document.querySelector('input[name="defaultFee"]:checked')?.value ?? 6);
    let todo = 0;
    sales.forEach(({ name, price, priceUnread }) => {
        const i = dropRows.length;
        const item = matchDropItem(name);
        if (!item || priceUnread) todo++;
        dropRows.push({ type: 'sell', item, price, fee, scissor: 'none', seller: getDefaultSeller(), sellerAuto: true, net: 0, ocrName: name, ocrPrice: price, priceUnread });
        appendDropRow(i);
        recalcDropRow(i);
    });
    expandSection('drops-section');
    showToast(`✅ 已加入 ${sales.length} 筆` + (skipped.length ? `，略過 ${skipped.length} 筆重複` : '') + (todo ? `，其中 ${todo} 筆請補上橘框的欄位` : ''));
}

// ==========================================================================
// ❄️ 雪花表格
// ==========================================================================
function onSnowTableChange(e) {
    const i = parseInt(e.target.dataset.index);
    if (isNaN(i) || !snowRows[i]) return;
    invalidateSettlement();
    if (e.target.classList.contains('snow-user')) {
        const selectedId = e.target.value;
        const member = members.find(m => m.id === selectedId);
        snowRows[i].user = member ? { id: member.id, name: member.name } : null;
    }
    if (e.target.classList.contains('snow-count')) { snowRows[i].count = parseFloat(e.target.value) || 0; recalcSnowRow(i); }
}

function onSnowTableClick(e) { if (e.target.classList.contains('snow-del')) removeSnowRow(parseInt(e.target.dataset.index)); }

function addSnowRow() {
    const i = snowRows.length;
    invalidateSettlement();
    snowRows.push({ user: null, count: 0, cost: 0 });
    appendSnowRow(i);
    expandSection('drops-section');
}

function appendSnowRow(i) {
    const row = snowRows[i];
    const userId = row.user?.id || '';
    const tr  = document.createElement('tr');
    tr.id = `snow-row-${i}`;
    tr.style.borderBottom = '1px solid #2a2a2a';
    tr.innerHTML = `
        <td style="padding:6px 4px;vertical-align:middle;">
            <select class="cloud-input snow-user" data-index="${i}" style="font-size:13px;padding:6px 8px;">
                ${buildSellerOptions(userId)}
            </select>
        </td>
        <td style="padding:6px 4px;vertical-align:middle;">
            <input type="number" class="cloud-input snow-count" data-index="${i}" value="${escapeHtml(row.count||'')}" placeholder="0" min="0" style="font-size:13px;padding:6px 8px;">
        </td>
        <td style="padding:6px 4px;text-align:right;vertical-align:middle;">
            <span id="snow-cost-${i}" style="color:#ff6b6b;font-weight:bold;font-size:13px;">${row.cost!=null?row.cost.toFixed(1)+'萬':'—'}</span>
        </td>
        <td style="padding:6px 4px;text-align:center;vertical-align:middle;">
            <button class="del-btn snow-del" data-index="${i}">✕</button>
        </td>
    `;
    document.getElementById('snow-table-body').appendChild(tr);
}

function recalcSnowRow(i) {
    const cost = Math.round(snowRows[i].count * getPrices().snow * 10) / 10;
    snowRows[i].cost = cost;
    const el = document.getElementById(`snow-cost-${i}`);
    if (el) el.innerText = cost.toFixed(1) + '萬';
}

function removeSnowRow(i) { snowRows.splice(i, 1); invalidateSettlement(); rerenderSnowTable(); }

function rerenderSnowTable() {
    document.getElementById('snow-table-body').innerHTML = '';
    const temp = [...snowRows]; snowRows = [];
    temp.forEach((row, i) => { snowRows.push(row); appendSnowRow(i); });
}

function refreshSnowUserOptions() {
    document.querySelectorAll('.snow-user').forEach(sel => { sel.innerHTML = buildSellerOptions(snowRows[sel.dataset.index]?.user?.id); }); // 以登記資料為準，隊員重新勾選後會自動選回
}

// ==========================================================================
// 💸 額外花費表格
// ==========================================================================
function onExtraCostTableChange(e) {
    const i = parseInt(e.target.dataset.index);
    if (isNaN(i) || !extraCostRows[i]) return;
    invalidateSettlement();
    if (e.target.classList.contains('extra-user'))   {
        const selectedId = e.target.value;
        const member = members.find(m => m.id === selectedId);
        extraCostRows[i].user = member ? { id: member.id, name: member.name } : null;
    }
    if (e.target.classList.contains('extra-item'))   {
        const val = e.target.value;
        if (val === '__add_new__') { handleAddNewExtraItem(e.target, i); return; }
        extraCostRows[i].item = val;
        // 剪刀自動帶入價格（鎖死）
        recalcExtraCostRow(i);
        toggleExtraCostAmount(i);
    }
    if (e.target.classList.contains('extra-amount')) { extraCostRows[i].amount = parseFloat(e.target.value) || 0; }
}

function onExtraCostTableClick(e) {
    if (e.target.classList.contains('extra-del')) removeExtraCostRow(parseInt(e.target.dataset.index));
}

function addExtraCostRow() {
    const i = extraCostRows.length;
    invalidateSettlement();
    extraCostRows.push({ user: null, item: '', amount: 0 });
    appendExtraCostRow(i);
}

// 取得額外花費項目下拉選項
function buildExtraItemOptions(selected = '') {
    const kc = document.getElementById('userKeyCode')?.value.trim();
    let html = '<option value="">— 選擇項目 —</option>';
    html += `<option value="__fancy__"   ${selected === '__fancy__'   ? 'selected' : ''}>神奇剪刀</option>`;
    html += `<option value="__platinum__"${selected === '__platinum__'? 'selected' : ''}>白金神奇剪刀</option>`;
    // 舊紀錄的項目已改名或刪除時，選單仍保留當時的名稱
    if (selected && !selected.startsWith('__') && !extraCostItems.includes(selected)) html += `<option value="${escapeHtml(selected)}" selected>${escapeHtml(selected)}</option>`;
    if (extraCostItems.length > 0) {
        html += '<option disabled>──────────</option>';
        extraCostItems.forEach(item => {
            html += `<option value="${escapeHtml(item)}" ${selected === item ? 'selected' : ''}>${escapeHtml(item)}</option>`;
        });
    }
    if (kc) html += `<option value="__add_new__">＋ 新增項目...</option>`;
    return html;
}

// 新增自訂額外花費項目
async function handleAddNewExtraItem(selectEl, rowIdx) {
    const name = prompt('請輸入新的項目名稱：');
    if (!name || !name.trim()) { selectEl.value = extraCostRows[rowIdx]?.item || ''; return; }
    const trimmed = name.trim();
    if (!extraCostItems.includes(trimmed)) {
        extraCostItems.push(trimmed);
        if (!(await saveSharedLists())) { selectEl.value = ''; return; }
    }
    // 更新所有 extra-item 下拉
    document.querySelectorAll('.extra-item').forEach(sel => {
        const cur = sel.value;
        sel.innerHTML = buildExtraItemOptions(cur);
    });
    selectEl.value = trimmed;
    const i = parseInt(selectEl.dataset.index);
    if (!isNaN(i) && extraCostRows[i]) { extraCostRows[i].item = trimmed; toggleExtraCostAmount(i); scheduleDraft(); }
}

// 根據項目決定金額欄位是否鎖死
function toggleExtraCostAmount(i) {
    const row     = extraCostRows[i];
    const amountEl = document.getElementById(`extra-amount-${i}`);
    if (!amountEl) return;
    const isScissor = row.item === '__fancy__' || row.item === '__platinum__';
    amountEl.disabled    = isScissor;
    amountEl.style.opacity = isScissor ? '0.6' : '1';
}

// 計算剪刀價格或保留自訂金額
function recalcExtraCostRow(i) {
    const row     = extraCostRows[i];
    const p       = getPrices();
    const amountEl = document.getElementById(`extra-amount-${i}`);
    if (!amountEl) return;
    if (row.item === '__fancy__') {
        const val = Math.round(p.fancy * 10) / 10;
        extraCostRows[i].amount = val;
        amountEl.value = val;
    } else if (row.item === '__platinum__') {
        const val = Math.round(p.platinum * 10) / 10;
        extraCostRows[i].amount = val;
        amountEl.value = val;
    }
}

function appendExtraCostRow(i) {
    const row    = extraCostRows[i];
    const userId = row.user?.id || '';
    const tr     = document.createElement('tr');
    tr.id = `extra-cost-row-${i}`;
    tr.style.borderBottom = '1px solid #2a2a2a';
    tr.innerHTML = `
        <td style="padding:6px 4px;vertical-align:middle;">
            <select class="cloud-input extra-user" data-index="${i}" style="font-size:13px;padding:6px 8px;">
                ${buildSellerOptions(userId)}
            </select>
        </td>
        <td style="padding:6px 4px;vertical-align:middle;">
            <select class="cloud-input extra-item" data-index="${i}" style="font-size:13px;padding:6px 8px;">
                ${buildExtraItemOptions(row.item)}
            </select>
        </td>
        <td style="padding:6px 4px;vertical-align:middle;">
            <input type="number" id="extra-amount-${i}" class="cloud-input extra-amount" data-index="${i}"
                value="${escapeHtml(row.amount || '')}" placeholder="0" style="font-size:13px;padding:6px 8px;">
        </td>
        <td style="padding:6px 4px;text-align:center;vertical-align:middle;">
            <button class="del-btn extra-del" data-index="${i}">✕</button>
        </td>
    `;
    document.getElementById('extra-cost-table-body').appendChild(tr);
    // 初始化金額鎖定狀態
    toggleExtraCostAmount(i);
}

function removeExtraCostRow(i) { extraCostRows.splice(i, 1); invalidateSettlement(); rerenderExtraCostTable(); }

function rerenderExtraCostTable() {
    document.getElementById('extra-cost-table-body').innerHTML = '';
    const temp = [...extraCostRows]; extraCostRows = [];
    temp.forEach((row, i) => { extraCostRows.push(row); appendExtraCostRow(i); });
}

function refreshExtraCostUserOptions() {
    document.querySelectorAll('.extra-user').forEach(sel => { sel.innerHTML = buildSellerOptions(extraCostRows[sel.dataset.index]?.user?.id); }); // 以登記資料為準，隊員重新勾選後會自動選回
}


// ==========================================================================
function resetSettlementUI() {
    document.getElementById('settlement-detail').style.display = 'none';
    document.getElementById('history-select').value            = '';
    document.getElementById('settlement-date').value           = getTodayStr();
    document.getElementById('btn-save-record').disabled        = true;
    document.getElementById('btn-delete-record').disabled      = true;
    currentHistoryIndex  = -1;
    lastSettlementResult = null;
    // 離開舊紀錄後，不留下已改名或刪除的王
    if (bossList.length > 0 && selectedBosses.some(b => !bossList.includes(b))) {
        selectedBosses = selectedBosses.filter(b => bossList.includes(b));
        renderBossSelect();
        renderAllDropItemSelects();
    }
}

function clearDrops() {
    const viewing = !draftActive && !!readDraft(); // 正在看歷史紀錄，而且有還沒儲存的登記
    if (dropRows.length === 0 && snowRows.length === 0 && extraCostRows.length === 0) {
        resetSettlementUI(); // 表格已空也要離開目前的紀錄，否則下一筆會蓋掉剛存的那筆
        if (viewing) restoreDraft();
        return;
    }
    if (!confirm(viewing ? "確定要離開這筆歷史紀錄，回到未完成的登記嗎？（歷史紀錄不會刪除）" : "確定要清空本次所有掉落物、雪花和額外花費資料嗎？")) return;
    dropRows = []; snowRows = []; extraCostRows = [];
    showPasteNotice('');
    document.getElementById('drops-table-body').innerHTML      = '';
    document.getElementById('snow-table-body').innerHTML       = '';
    document.getElementById('extra-cost-table-body').innerHTML = '';
    resetSettlementUI();
    if (viewing && restoreDraft()) { showToast('📝 已回到未完成的登記'); return; }
    removeDraft();
    draftActive = true;
    showToast("🗑 已清空本次資料");
}

// ==========================================================================
// 📝 登記草稿：還沒儲存的新登記存在這台電腦，重新整理後自動還原
// ==========================================================================
// 只存新登記，看歷史紀錄或修改歷史紀錄時不存，也不會蓋掉草稿
const DRAFT_KEY = 'maple_drops_draft';
let draftActive = true;  // 表格裡的是新登記（不是歷史紀錄）
let draftTimer  = null;
let draftSaved  = '';    // 這個網頁最後一次存的內容，沒變就不寫，避免蓋掉另一個分頁剛存的

function readDraft() {
    const d = readLocalJson(DRAFT_KEY);
    return d && Array.isArray(d.drops) && Array.isArray(d.snows) && Array.isArray(d.extras) && Array.isArray(d.bosses) ? d : null;
}

// 登記內容有變動：稍後存檔（等這次的修改都套用完）
function scheduleDraft() {
    if (!draftActive) {
        if (currentHistoryIndex >= 0 || readDraft()) return;
        draftActive = true; // 從歷史紀錄離開後直接接著改，當成新登記
    }
    clearTimeout(draftTimer);
    draftTimer = setTimeout(saveDraft, 300);
}

function flushDraft() { if (draftTimer) saveDraft(); }

function saveDraft() {
    clearTimeout(draftTimer);
    draftTimer = null;
    if (!draftActive) return;
    if (dropRows.length === 0 && snowRows.length === 0 && extraCostRows.length === 0) {
        if (draftSaved) removeDraft();
        return;
    }
    const date = document.getElementById('settlement-date').value;
    const text = JSON.stringify({
        bosses: selectedBosses, drops: dropRows, snows: snowRows, extras: extraCostRows,
        date: date === getTodayStr() ? '' : date, // 沒特別選日期時，還原當天用當天的日期
        // 隊員名單沒載入成功時，沿用原本記的
        members: members.length > 0 ? buildMemberSettings() : (readDraft()?.members || {}),
    });
    if (text === draftSaved) return;
    try { localStorage.setItem(DRAFT_KEY, text); draftSaved = text; }
    catch (e) { console.error("登記草稿儲存失敗：", e); }
}

function removeDraft() {
    clearTimeout(draftTimer);
    draftTimer = null;
    draftSaved = '';
    localStorage.removeItem(DRAFT_KEY);
    updateDraftButton();
}

// 把草稿放回畫面，沒有草稿時回傳 false
function restoreDraft() {
    const d = readDraft();
    if (!d) return false;
    resetSettlementUI(); // 離開目前看的歷史紀錄
    draftActive = true;
    draftSaved  = JSON.stringify(d);
    if (d.date) document.getElementById('settlement-date').value = d.date;
    members = members.map(m => ({ ...m, checked: d.members?.[m.id]?.checked ?? false, ratio: d.members?.[m.id]?.ratio ?? 1 }));
    selectedBosses = d.bosses;
    dropRows = d.drops; snowRows = d.snows; extraCostRows = d.extras;
    showPasteNotice('');
    renderMembers();
    renderBossSelect();
    rerenderDropTable();
    rerenderSnowTable();
    rerenderExtraCostTable();
    recalcAllRows(); // 匯率可能改過
    updateDraftButton();
    return true;
}

// 看歷史紀錄時，有草稿才顯示「回到未完成的登記」
function updateDraftButton() {
    const btn = document.getElementById('btn-back-draft');
    const d   = draftActive ? null : readDraft();
    btn.style.display = d ? 'block' : 'none';
    if (d) btn.innerText = `📝 回到未完成的登記（${d.drops.length + d.snows.length + d.extras.length} 筆）`;
}

// ==========================================================================
// ✅ 結算前驗證
// ==========================================================================
function validateBeforeSettle() {
    // 賣家/使用者必須是有勾選參加的隊員，否則那筆錢會算進總額卻沒有人負責
    const activeIds = getActiveMembers().map(m => m.id);
    const checkUser = (person, label, role) => {
        if (!person?.id) { alert(`${label}尚未選擇${role}！`); return false; }
        if (!activeIds.includes(person.id)) {
            alert(`${label}的${role}「${getMemberNameById(person.id, person.name)}」沒有勾選參加！\n請到隊員表格勾選；如果不參與分紅，勾選後把比例設為 0。`);
            return false;
        }
        return true;
    };
    for (let i = 0; i < dropRows.length; i++) {
        if (!dropRows[i].item) { alert(`第 ${i+1} 筆掉落物尚未選擇名稱！`); return false; }
        if (dropRows[i].priceUnread) { alert(`第 ${i+1} 筆掉落物的價格沒有辨識出來，請填寫價格！`); return false; }
        if (!checkUser(dropRows[i].seller, `第 ${i+1} 筆掉落物`, '賣家/自用者')) return false;
    }
    for (let i = 0; i < snowRows.length; i++) {
        if (!checkUser(snowRows[i].user, `第 ${i+1} 筆雪花紀錄`, '使用者')) return false;
    }
    for (let i = 0; i < extraCostRows.length; i++) {
        if (!extraCostRows[i].item) { alert(`第 ${i+1} 筆額外花費尚未選擇項目！`); return false; }
        if (!checkUser(extraCostRows[i].user, `第 ${i+1} 筆額外花費`, '使用者')) return false;
    }
    if (getActiveMembers().length === 0)                { alert("請先在隊員表格勾選參加的隊員！"); return false; }
    if (dropRows.length === 0 && snowRows.length === 0) { alert("請先登記掉落物或雪花！");         return false; }
    return true;
}

// ==========================================================================
// 🧮 結算引擎
// ==========================================================================
function executeSettlement() {
    if (!validateBeforeSettle()) return;
    const active = getActiveMembers();
    const prices = getPrices();

    const actualIncome = {};
    active.forEach(m => { actualIncome[m.id] = 0; });
    dropRows.forEach(row => {
        const sid = row.seller?.id;
        if (sid && actualIncome.hasOwnProperty(sid)) actualIncome[sid] += row.net;
    });

    let totalPool = 0;
    dropRows.forEach(row => { totalPool += row.net; });

    const snowCostPerMember  = {};
    const extraCostPerMember = {};
    active.forEach(m => { snowCostPerMember[m.id] = 0; extraCostPerMember[m.id] = 0; });
    let totalSnowCost  = 0;
    let totalExtraCost = 0;
    snowRows.forEach(row => {
        totalPool -= row.cost; totalSnowCost += row.cost;
        const uid = row.user?.id;
        if (uid && snowCostPerMember.hasOwnProperty(uid)) snowCostPerMember[uid] += row.cost;
    });
    extraCostRows.forEach(row => {
        totalPool -= row.amount; totalExtraCost += row.amount;
        const uid = row.user?.id;
        if (uid && extraCostPerMember.hasOwnProperty(uid)) extraCostPerMember[uid] += row.amount;
    });

    // 比例：只有空白/不是數字時才補 1，填 0 就是 0（該隊員不參與分錢，但自己賣的收入仍會被拿出來分）
    const getRatio = m => (Number.isFinite(m.ratio) ? m.ratio : 1);
    const totalRatio = active.reduce((s, m) => s + getRatio(m), 0);
    if (totalRatio <= 0) {
        alert("所有參加隊員的比例都是 0，無法分配！");
        return;
    }
    const shouldGet  = {};
    active.forEach(m => {
        const base = Math.round((totalPool * getRatio(m) / totalRatio) * 10) / 10;
        shouldGet[m.id] = Math.round((base + (snowCostPerMember[m.id] || 0) + (extraCostPerMember[m.id] || 0)) * 10) / 10;
    });

    const diff = {};
    active.forEach(m => { diff[m.id] = Math.round((actualIncome[m.id] - shouldGet[m.id]) * 10) / 10; });

    const payments = calcPayments(diff, active, prices);
    const result   = { totalPool, totalSnowCost, totalExtraCost, shouldGet, actualIncome, diff, payments };
    renderSettlementResult(result, active);
    lastSettlementResult = result;
    document.getElementById('btn-save-record').disabled = false;
}

function calcPayments(diff, active, prices) {
    let payers    = active.filter(m => diff[m.id] >  0.01).map(m => ({ id: m.id, name: m.name, amount:  diff[m.id] }));
    let receivers = active.filter(m => diff[m.id] < -0.01).map(m => ({ id: m.id, name: m.name, amount: -diff[m.id] }));
    const payments = [];
    let pi = 0, ri = 0;
    while (pi < payers.length && ri < receivers.length) {
        const p = payers[pi], r = receivers[ri];
        const amount = Math.round(Math.min(p.amount, r.amount) * 10) / 10;
        payments.push({ fromId: p.id, from: p.name, toId: r.id, to: r.name, amount, ...suggestBlocks(amount, prices) });
        p.amount = Math.round((p.amount - amount) * 10) / 10;
        r.amount = Math.round((r.amount - amount) * 10) / 10;
        if (p.amount < 0.01) pi++;
        if (r.amount < 0.01) ri++;
    }
    return payments;
}

function suggestBlocks(amount, prices) {
    let rem = amount, fancyCount = 0, suspCount = 0;
    if (prices.cubeFancy > 0)      { fancyCount = Math.floor(rem / prices.cubeFancy);      rem = Math.round((rem - fancyCount * prices.cubeFancy) * 10) / 10; }
    if (prices.cubeSuspicious > 0) { suspCount  = Math.floor(rem / prices.cubeSuspicious); rem = Math.round((rem - suspCount  * prices.cubeSuspicious) * 10) / 10; }
    return { fancyCount, suspCount, remainder: rem };
}

// ==========================================================================
// 🖼️ 結算結果渲染
// ==========================================================================
function renderSettlementResult(result, active, dropsSnapshot, snowsSnapshot, extraCostsSnapshot) {
    const { totalPool, shouldGet, actualIncome, diff, payments } = result;
    const displayDrops      = dropsSnapshot      || dropRows;
    const displaySnows      = snowsSnapshot      || snowRows;
    const displayExtraCosts = extraCostsSnapshot || extraCostRows;
    document.getElementById('settlement-detail').style.display = 'block';

    let dropsHtml = '<div class="detail-section-title">📦 掉落物收入</div>';
    if (displayDrops.length === 0) {
        dropsHtml += '<div class="detail-row" style="color:#666;">（無）</div>';
    } else {
        displayDrops.forEach(d => {
            const sellerName = d.seller?.id
                ? getMemberNameById(d.seller.id, d.seller.name)
                : (d.seller?.name || d.seller || '');
            const label = d.type === 'sell'
                ? `${d.item}（${sellerName}）`
                : `${d.item}（${sellerName} 自用）`;
            const color = d.type === 'sell' ? '#64b5f6' : '#b39ddb';
            dropsHtml += `<div class="detail-row"><span>${escapeHtml(label)}</span><span style="color:${color};">${d.net.toFixed(1)}萬</span></div>`;
        });
    }
    document.getElementById('detail-drops').innerHTML = dropsHtml;

    let snowHtml = '<div class="detail-section-title">❄️ 雪花消耗</div>';
    if (displaySnows.length === 0) {
        snowHtml += '<div class="detail-row" style="color:#666;">（無）</div>';
    } else {
        displaySnows.forEach(s => {
            const userName = s.user?.id
                ? getMemberNameById(s.user.id, s.user.name)
                : (s.user?.name || s.user || '');
            snowHtml += `<div class="detail-row"><span>${escapeHtml(userName)} × ${escapeHtml(s.count)}個</span><span style="color:#ff6b6b;">-${s.cost.toFixed(1)}萬</span></div>`;
        });
    }
    document.getElementById('detail-snow').innerHTML = snowHtml;

    // 額外花費明細
    let extraHtml = '<div class="detail-section-title">💸 額外花費</div>';
    if (displayExtraCosts.length === 0) {
        extraHtml += '<div class="detail-row" style="color:#666;">（無）</div>';
    } else {
        displayExtraCosts.forEach(ec => {
            const userName = ec.user?.id
                ? getMemberNameById(ec.user.id, ec.user.name)
                : (ec.user?.name || ec.user || '');
            const itemName = ec.item === '__fancy__' ? '神奇剪刀' : ec.item === '__platinum__' ? '白金神奇剪刀' : ec.item;
            extraHtml += `<div class="detail-row"><span>${escapeHtml(userName)}（${escapeHtml(itemName)}）</span><span style="color:#ff6b6b;">-${(ec.amount||0).toFixed(1)}萬</span></div>`;
        });
    }
    // 額外花費明細插入 detail-snow 後面（需要在 HTML 加 detail-extra）
    const detailExtraEl = document.getElementById('detail-extra');
    if (detailExtraEl) detailExtraEl.innerHTML = extraHtml;

    document.getElementById('detail-total').innerText = totalPool.toFixed(1) + '萬';

    const tbody = document.getElementById('settlement-member-body');
    tbody.innerHTML = '';
    active.forEach(m => {
        const income = actualIncome[m.id] ?? actualIncome[m.name] ?? 0;
        const should = shouldGet[m.id]    ?? shouldGet[m.name]    ?? 0;
        const d      = diff[m.id]         ?? diff[m.name]         ?? 0;
        const displayName = getMemberNameById(m.id, m.name);
        const color = d >= 0 ? '#ff9f43' : '#64b5f6';
        const sign  = d >= 0 ? '+' : '';
        const tr = document.createElement('tr');
        tr.style.borderBottom = '1px solid #2a2a2a';
        tr.innerHTML = `
            <td style="padding:6px 4px;">${escapeHtml(displayName)}</td>
            <td style="padding:6px 4px;text-align:right;color:#ccc;">${income.toFixed(1)}萬</td>
            <td style="padding:6px 4px;text-align:right;color:#ccc;">${should.toFixed(1)}萬</td>
            <td style="padding:6px 4px;text-align:right;color:${color};font-weight:bold;">${sign}${d.toFixed(1)}萬</td>
        `;
        tbody.appendChild(tr);
    });

    const payEl = document.getElementById('payment-instructions');
    if (payments.length === 0) {
        payEl.innerHTML = '<div style="color:#666;font-size:13px;">無需付款，大家收支平衡！</div>';
    } else {
        payEl.innerHTML = payments.map(p => `
            <div class="payment-row">
                <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;">
                    <span style="color:#ff6b6b;font-weight:bold;">${escapeHtml(getMemberNameById(p.fromId, p.from))}</span>
                    <span style="color:#666;">→</span>
                    <span style="color:#4dae4c;font-weight:bold;">${escapeHtml(getMemberNameById(p.toId, p.to))}</span>
                    <span style="margin-left:auto;color:#fff;font-weight:bold;">${p.amount.toFixed(1)}萬</span>
                </div>
                <div style="font-size:12px;color:#aaa;padding-left:4px;">
                    奇幻方塊 <b style="color:#fff;">${escapeHtml(p.fancyCount)}</b> 個
                    ＋ 可疑方塊 <b style="color:#fff;">${escapeHtml(p.suspCount)}</b> 個
                    ＋ 餘額 <b style="color:#fff;">${p.remainder.toFixed(1)}</b> 萬楓幣
                </div>
            </div>
        `).join('');
    }
    showToast("✅ 結算完成！");
    expandSection('settlement-section');
}

// ==========================================================================
// 📜 歷史紀錄
// ==========================================================================
// 判斷是不是同一筆歷史紀錄（舊紀錄沒有 sharedId，改用內容比對）
function isSameRecord(a, b) {
    if (!a || !b) return false;
    return (a.sharedId || b.sharedId) ? a.sharedId === b.sharedId : isSameData(a, b);
}

// 依日期由新到舊排序
function sortHistory(list) {
    return list.sort((a, b) => new Date(b.date) - new Date(a.date));
}

// 新增一筆到歷史紀錄（最多保留 100 筆，超過時刪除最舊的）
function insertHistory(list, record) {
    const next = [record, ...list];
    if (next.length > 100) next.pop();
    return sortHistory(next);
}

// 用 transaction 修改個人雲端歷史：以雲端最新版為基礎，避免兩台電腦互相覆蓋
async function updatePlayerHistory(kc, change) {
    const ref = doc(db, "player_history", kc);
    return runTransaction(db, async (tx) => {
        const snap = await tx.get(ref);
        const next = change(snap.exists() ? (snap.data().history || []) : []);
        tx.set(ref, { history: next });
        return next;
    }, TX_OPTIONS);
}

// 把一次變更存到個人雲端歷史，依序執行；全部存完後把雲端版本同步回畫面
let historyQueue   = Promise.resolve();
let historyPending = 0;
function syncPlayerHistory(kc, change) {
    historyPending++;
    historyQueue = historyQueue.then(async () => {
        try {
            const cloudList = await updatePlayerHistory(kc, change);
            // 沒載入過這個代碼時，不動畫面上的本機紀錄
            if (historyPending > 1 || kc !== loadedKeycode) return;
            const current = settlementHistory[currentHistoryIndex];
            settlementHistory   = cloudList;
            currentHistoryIndex = current ? cloudList.findIndex(r => isSameRecord(r, current)) : -1;
            localStorage.setItem('maple_settlement_history', JSON.stringify(settlementHistory));
            renderHistorySelect();
            document.getElementById('history-select').value = currentHistoryIndex >= 0 ? String(currentHistoryIndex) : '';
        } catch (e) {
            console.error("歷史雲端儲存失敗：", e);
            showToast('❌ 歷史紀錄雲端儲存失敗：' + e.message);
        } finally {
            historyPending--;
        }
    });
}

function saveSettlementRecord() {
    if (!lastSettlementResult) { alert("請先執行結算！"); return; }
    const kc = document.getElementById('userKeyCode')?.value.trim();

    const record = {
        date:       document.getElementById('settlement-date')?.value || getTodayStr(),
        boss:       selectedBosses.length > 0 ? selectedBosses.join('、') : '未知',
        result:     lastSettlementResult,
        drops:      JSON.parse(JSON.stringify(dropRows)),
        snows:      JSON.parse(JSON.stringify(snowRows)),
        extraCosts: JSON.parse(JSON.stringify(extraCostRows)),
        members:    JSON.parse(JSON.stringify(getActiveMembers()))
    };

    if (currentHistoryIndex >= 0) {
        // 更新現有紀錄：保留原本的 sharedId
        const oldRecord = settlementHistory[currentHistoryIndex];
        record.sharedId = oldRecord?.sharedId || null;
        settlementHistory[currentHistoryIndex] = record;
        if (kc) syncPlayerHistory(kc, list => {
            const i = list.findIndex(r => isSameRecord(r, oldRecord));
            return i === -1 ? insertHistory(list, record) : list.map((r, j) => (j === i ? record : r));
        });

        // 同步更新共用雲端對應的那筆
        if (kc && record.sharedId) {
            updateSharedHistory(record.sharedId, {
                date:    record.date,
                boss:    record.boss,
                result:  record.result,
                members: record.members,
            });
        }
    } else {
        // 新增紀錄：產生新的 sharedId 並存入共用雲端
        const sharedId = `${kc}_${Date.now()}_${generateId()}`; // 加亂數避免同時儲存時撞號
        record.sharedId = sharedId;
        settlementHistory   = insertHistory(settlementHistory, record);
        if (draftActive) { removeDraft(); draftActive = false; } // 已存成紀錄，不再是草稿
        // 排序後不一定在第一筆（例如補登較舊的日期），要找到實際位置，否則之後會刪到別筆
        currentHistoryIndex = settlementHistory.indexOf(record);
        if (kc) syncPlayerHistory(kc, list => insertHistory(list, record));

        if (kc) {
            const sharedRecord = {
                id:      sharedId,
                keycode: kc,
                date:    record.date,
                boss:    record.boss,
                result:  record.result,
                members: record.members,
            };
            saveToSharedHistory(sharedRecord);
        }
    }

    localStorage.setItem('maple_settlement_history', JSON.stringify(settlementHistory));
    renderHistorySelect();
    const sel = document.getElementById('history-select');
    if (sel) {
        sel.dataset.skipChange = 'true';
        sel.value = String(currentHistoryIndex);
        setTimeout(() => { delete sel.dataset.skipChange; }, 100);
    }
    document.getElementById('btn-delete-record').disabled = false;
    document.getElementById('btn-save-record').disabled = true;
    showToast("💾 紀錄已儲存！");
}

// ==========================================================================
// 📋 共用結算紀錄（管理員功能）
// ==========================================================================
let sharedHistory        = [];   // 從共用雲端載入的結算紀錄
let sharedHistoryFailed  = false; // 讀取失敗（和「沒有紀錄」分開顯示）
let selectedSharedIds    = [];   // 目前勾選的紀錄 id 陣列
let lastMergedDiff       = null; // 最後一次合併計算的差額結果（用於已結清）

// 用 transaction 修改共用紀錄：永遠以雲端最新版為基礎，避免蓋掉別人剛存的紀錄
// change(records) 回傳新的陣列；回傳 null 表示不用改
// 依序執行：例如剛儲存就刪除時，要等儲存完成才刪，否則會找不到紀錄而刪不掉
let sharedHistoryQueue = Promise.resolve();
function changeSharedHistory(change) {
    const ref = doc(db, 'shared_data', 'shared_history');
    const job = sharedHistoryQueue.then(() => runTransaction(db, async (tx) => {
        const snap    = await tx.get(ref);
        const records = snap.exists() ? (snap.data().records || []) : [];
        const next    = change(records);
        if (next) tx.set(ref, { records: next });
        return next || records;
    }, TX_OPTIONS));
    sharedHistoryQueue = job.catch(() => {});
    return job;
}

// 儲存一筆紀錄到共用雲端
async function saveToSharedHistory(record) {
    try {
        await changeSharedHistory(records => [record, ...records]);
        // 如果管理員區塊已經顯示，重新載入
        if (isAdmin) loadSharedHistory();
    } catch(e) {
        console.error('共用紀錄儲存失敗：', e);
        showToast('❌ 共用紀錄儲存失敗：' + e.message);
    }
}

// 更新共用雲端對應的那筆紀錄
async function updateSharedHistory(sharedId, updates) {
    try {
        await changeSharedHistory(records => (records.some(r => r.id === sharedId)
            ? records.map(r => (r.id === sharedId ? { ...r, ...updates } : r))
            : null));
        if (isAdmin) loadSharedHistory();
    } catch(e) {
        console.error('共用紀錄更新失敗：', e);
        showToast('❌ 共用紀錄更新失敗：' + e.message);
    }
}

// 刪除共用雲端對應的那筆紀錄
async function deleteFromSharedHistory(sharedId) {
    if (!sharedId) return;
    try {
        await changeSharedHistory(records => (records.some(r => r.id === sharedId)
            ? records.filter(r => r.id !== sharedId)
            : null));
        if (isAdmin) loadSharedHistory();
    } catch(e) {
        console.error('共用紀錄刪除失敗：', e);
        showToast('❌ 共用紀錄刪除失敗：' + e.message);
    }
}

// 從共用雲端載入所有結算紀錄
async function loadSharedHistory() {
    try {
        const snap = await getDoc(doc(db, 'shared_data', 'shared_history'));
        sharedHistory = snap.exists() ? (snap.data().records || []) : [];
        sharedHistoryFailed = false;
    } catch(e) {
        console.error('共用紀錄讀取失敗：', e);
        sharedHistory = [];
        sharedHistoryFailed = true;
    }
    renderSharedHistoryList();
}

// 更新全選框、已選筆數和合併按鈕
function updateSharedSelection() {
    const total = sharedHistory.length;
    // 只算還在清單上的，別人已經結清的不算
    const count = sharedHistory.filter(r => selectedSharedIds.includes(r.id)).length;
    const all   = document.getElementById('shared-history-check-all');
    all.checked       = total > 0 && count === total;
    all.indeterminate = count > 0 && count < total; // 只勾一部分時顯示「－」
    document.getElementById('shared-history-count').textContent = `已選 ${count}／${total} 筆`;
    document.getElementById('shared-history-select-all').style.display = total > 0 ? 'flex' : 'none';
    // 有勾選才啟用合併按鈕
    document.getElementById('btn-merge-payments').disabled = count === 0;
}

// 勾選有變動（逐筆或全選）：清空已結清按鈕和合併結果，要重新合併才能結清
function onSharedSelectionChange() {
    updateSharedSelection();
    document.getElementById('btn-settle-clear').disabled = true;
    document.getElementById('merged-payment-result').style.display = 'none';
    lastMergedDiff = null;
}

// 全選／取消全選
function toggleAllShared(checked) {
    selectedSharedIds = checked ? sharedHistory.map(r => r.id) : [];
    document.querySelectorAll('#shared-history-list input[type="checkbox"]').forEach(cb => { cb.checked = checked; });
    onSharedSelectionChange();
}

// 渲染共用紀錄勾選清單
function renderSharedHistoryList() {
    const el = document.getElementById('shared-history-list');
    if (!el) return;
    updateSharedSelection();
    if (sharedHistoryFailed) {
        el.innerHTML = '<div style="padding:16px;text-align:center;color:#ff9f43;font-size:13px;">⚠️ 共用紀錄讀取失敗，請確認網路。<button type="button" class="calc-btn btn-gray" style="width:auto;margin:10px auto 0;padding:6px 16px;display:block;">再試一次</button></div>';
        el.querySelector('button').addEventListener('click', (e) => { e.target.disabled = true; e.target.innerText = '讀取中...'; loadSharedHistory(); });
        return;
    }
    if (sharedHistory.length === 0) {
        el.innerHTML = '<div style="padding:16px;text-align:center;color:#555;font-size:13px;">尚無共用紀錄</div>';
        return;
    }
    el.innerHTML = sharedHistory.map(r => `
        <label style="display:flex;align-items:center;gap:10px;padding:10px 14px;border-bottom:1px solid #2a2a2a;cursor:pointer;font-size:13px;color:#e0e0e0;" onmouseover="this.style.background='#252525'" onmouseout="this.style.background=''">
            <input type="checkbox" data-id="${escapeHtml(r.id)}" style="width:15px;height:15px;cursor:pointer;" ${selectedSharedIds.includes(r.id) ? 'checked' : ''}>
            <span style="color:#aaa;white-space:nowrap;">${escapeHtml(r.date)}</span>
            <span style="flex:1;">${escapeHtml(r.boss)}</span>
            <span style="color:#666;font-size:12px;white-space:nowrap;">[${escapeHtml(r.keycode || '—')}]</span>
        </label>
    `).join('');

    el.querySelectorAll('input[type="checkbox"]').forEach(cb => {
        cb.addEventListener('change', () => {
            const id = cb.dataset.id;
            if (cb.checked) {
                if (!selectedSharedIds.includes(id)) selectedSharedIds.push(id);
            } else {
                selectedSharedIds = selectedSharedIds.filter(i => i !== id);
            }
            onSharedSelectionChange();
        });
    });
}

// 合併付款指示：把勾選的紀錄差額加總重新計算
function mergePayments() {
    const selected = sharedHistory.filter(r => selectedSharedIds.includes(r.id));
    if (selected.length === 0) { showToast('⚠️ 請先勾選紀錄！'); return; }

    // 收集所有成員（以 id 為主，name 為輔）
    const memberMap = {}; // { id: name }
    selected.forEach(r => {
        (r.members || []).forEach(m => { memberMap[m.id] = m.name; });
    });

    // 加總每人差額
    const totalDiff = {};
    selected.forEach(r => {
        const { diff, actualIncome, shouldGet } = r.result;
        // diff 可能用 id 或 name 當 key，統一用 id
        (r.members || []).forEach(m => {
            const d = diff?.[m.id] ?? diff?.[m.name] ?? 0;
            totalDiff[m.id] = (totalDiff[m.id] || 0) + d;
        });
    });

    // 四捨五入
    Object.keys(totalDiff).forEach(id => {
        totalDiff[id] = Math.round(totalDiff[id] * 10) / 10;
    });

    // 計算最少付款路徑
    const prices  = getPrices();
    const members = Object.keys(totalDiff).map(id => ({ id, name: memberMap[id] || id }));
    const payments = calcPayments(totalDiff, members, prices);

    // 記住這次計算用的紀錄內容，結清時確認雲端上沒有被別人改過
    lastMergedDiff = { totalDiff, memberMap, payments, records: cloneData(selected) };

    // 渲染合併結果
    const detailEl = document.getElementById('merged-payment-detail');
    if (payments.length === 0) {
        detailEl.innerHTML = '<div style="color:#666;font-size:13px;">無需付款，大家收支平衡！</div>';
    } else {
        detailEl.innerHTML = payments.map(p => `
            <div class="payment-row">
                <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;">
                    <span style="color:#ff6b6b;font-weight:bold;">${escapeHtml(getMemberNameById(p.fromId, p.from))}</span>
                    <span style="color:#666;">→</span>
                    <span style="color:#4dae4c;font-weight:bold;">${escapeHtml(getMemberNameById(p.toId, p.to))}</span>
                    <span style="margin-left:auto;color:#fff;font-weight:bold;">${p.amount.toFixed(1)}萬</span>
                </div>
                <div style="font-size:12px;color:#aaa;padding-left:4px;">
                    奇幻方塊 <b style="color:#fff;">${escapeHtml(p.fancyCount)}</b> 個
                    ＋ 可疑方塊 <b style="color:#fff;">${escapeHtml(p.suspCount)}</b> 個
                    ＋ 餘額 <b style="color:#fff;">${p.remainder.toFixed(1)}</b> 萬楓幣
                </div>
            </div>
        `).join('');
    }

    document.getElementById('merged-payment-result').style.display = 'block';
    document.getElementById('btn-settle-clear').disabled = false;
    showToast('✅ 合併計算完成');
}

// ==========================================================================
// 🖼️ 分紅複製圖片
// ==========================================================================
// 物品結算圖片：收支明細 + 每人分紅明細（不含付款指示），直接取用畫面上已算好的內容
async function copySettlementImage() {
    if (!lastSettlementResult) { showToast('⚠️ 請先執行結算！'); return; }
    const html = id => document.getElementById(id).innerHTML;
    const date = document.getElementById('settlement-date')?.value || getTodayStr();
    // 舊紀錄的王如果已從名單刪除，改用紀錄裡的名稱
    const boss = selectedBosses.join('、') || settlementHistory[currentHistoryIndex]?.boss || '未知';
    await copyHtmlAsImage(`
        <div class="settle-img-title">💰 ${escapeHtml(date)}　${escapeHtml(boss)}</div>
        <div class="settle-img-box">
            <div class="settle-img-label">📊 收支明細</div>
            ${html('detail-drops')}${html('detail-snow')}${html('detail-extra')}
            <div class="settle-img-total"><span>可分配淨額</span><span style="color:#64b5f6;">${html('detail-total')}</span></div>
        </div>
        <div class="settle-img-box">
            <div class="settle-img-label">👤 每人分紅明細</div>
            <table class="settle-img-table">
                <thead><tr><th>隊員</th><th>實際收入</th><th>應得金額</th><th>差額</th></tr></thead>
                <tbody>${html('settlement-member-body')}</tbody>
            </table>
        </div>`, document.getElementById('btn-copy-settlement-image'), 560);
}

// 合併付款圖片：合併了哪幾筆 + 付款指示
async function copyMergedPaymentImage() {
    if (!lastMergedDiff) { showToast('⚠️ 請先執行合併付款指示！'); return; }
    const records = [...lastMergedDiff.records].sort((a, b) => String(a.date).localeCompare(String(b.date)));
    await copyHtmlAsImage(`
        <div class="settle-img-title">💸 合併付款指示</div>
        <div class="settle-img-box">
            <div class="settle-img-label">📋 合併的紀錄（${records.length} 筆）</div>
            ${records.map(r => `<div class="settle-img-record">${escapeHtml(r.date)}　${escapeHtml(r.boss)}</div>`).join('')}
        </div>
        <div class="settle-img-box">${document.getElementById('merged-payment-detail').innerHTML}</div>`,
        document.getElementById('btn-copy-merged-image'), 560);
}

// 已結清：刪除勾選的共用紀錄
async function settleAndClear() {
    if (!lastMergedDiff) { showToast('⚠️ 請先執行合併付款指示！'); return; }
    const settled = lastMergedDiff.records;
    if (!confirm(`確定要刪除這 ${settled.length} 筆紀錄嗎？（個人紀錄不受影響）`)) return;

    let changed = false; // 計算後有紀錄被別人修改或結清
    try {
        // 只刪除這次結清的紀錄，別人剛存的新紀錄會保留
        sharedHistory = await changeSharedHistory(records => {
            changed = settled.some(s => !isSameData(records.find(r => r.id === s.id), s));
            return changed ? null : records.filter(r => !settled.some(s => s.id === r.id));
        });
        if (changed) {
            selectedSharedIds = selectedSharedIds.filter(id => sharedHistory.some(r => r.id === id));
            lastMergedDiff    = null;
            document.getElementById('btn-settle-clear').disabled        = true;
            document.getElementById('merged-payment-result').style.display = 'none';
            renderSharedHistoryList();
            alert('⚠️ 勾選的紀錄已被其他人修改或結清，清單已更新，請重新合併計算！');
            return;
        }
        selectedSharedIds = [];
        lastMergedDiff    = null;
        document.getElementById('btn-settle-clear').disabled        = true;
        document.getElementById('merged-payment-result').style.display = 'none';
        renderSharedHistoryList();
        showToast('✅ 已結清，紀錄已刪除');
    } catch(e) {
        showToast('❌ 刪除失敗：' + e.message);
    }
}

function deleteHistoryRecord() {
    if (currentHistoryIndex < 0) return; // 沒有選到紀錄就不刪，避免誤刪第一筆
    if (!confirm("確定要刪除此筆紀錄嗎？")) return;
    const idx = currentHistoryIndex;
    const deletedRecord = settlementHistory[idx];
    settlementHistory.splice(idx, 1);
    localStorage.setItem('maple_settlement_history', JSON.stringify(settlementHistory));
    const kc = document.getElementById('userKeyCode')?.value.trim();
    if (kc) {
        syncPlayerHistory(kc, list => {
            const i = list.findIndex(r => isSameRecord(r, deletedRecord));
            return i === -1 ? list : list.filter((r, j) => j !== i);
        });
        // 同時刪除共用雲端對應的那筆
        if (deletedRecord?.sharedId) deleteFromSharedHistory(deletedRecord.sharedId);
    }
    currentHistoryIndex = -1;
    renderHistorySelect();
    document.getElementById('history-select').value        = '';
    document.getElementById('btn-delete-record').disabled  = true;
    document.getElementById('btn-save-record').disabled    = true;
    document.getElementById('settlement-detail').style.display = 'none';
    if (!draftActive) restoreDraft(); // 有還沒儲存的登記就回到那裡
    showToast("🗑 紀錄已刪除");
}

function renderHistorySelect() {
    const sel = document.getElementById('history-select');
    if (!sel) return;
    sel.innerHTML = '<option value="">— 選擇歷史紀錄 —</option>';
    settlementHistory.forEach((r, i) => { sel.innerHTML += `<option value="${i}">${escapeHtml(r.date)} ${escapeHtml(r.boss)}</option>`; });
}

function loadHistoryRecord() {
    const sel = document.getElementById('history-select');
    if (sel?.dataset.skipChange === 'true') return;
    const idx = sel?.value;
    if (idx === '' || idx === undefined) {
        currentHistoryIndex = -1;
        document.getElementById('btn-delete-record').disabled = true;
        if (!draftActive && restoreDraft()) showToast('📝 已回到未完成的登記');
        return;
    }
    const record = settlementHistory[parseInt(idx)];
    if (!record) return;
    flushDraft(); // 先存好還沒儲存的登記，再換成歷史紀錄
    draftActive = false;
    currentHistoryIndex = parseInt(idx);

    if (record.members) {
        const checkedIds   = record.members.map(m => m.id).filter(Boolean);
        const checkedNames = record.members.map(m => m.name);
        members = members.map(m => ({
            ...m,
            checked: checkedIds.includes(m.id) || checkedNames.includes(m.name),
            ratio:   record.members.find(rm => rm.id === m.id || rm.name === m.name)?.ratio ?? m.ratio
        }));
        renderMembers();
    }

    if (record.boss) {
        // 還原多選王狀態（舊紀錄可能是單一字串，新紀錄是頓號分隔）；已改名或刪除的王保留當時的名稱
        selectedBosses = record.boss === '未知' ? [] : record.boss.split('、');
        renderBossSelect();
        updateDropButtons();
    }

    if (record.date) document.getElementById('settlement-date').value = record.date;

    showPasteNotice(''); // 換了一份清單，之前的略過提醒不適用
    dropRows = cloneData(record.drops || []); // 複製一份，避免在表格上修改時直接改到原紀錄
    dropRows.forEach(row => { row.sellerAuto = false; }); // 舊紀錄的賣家固定，之後更換本次賣家時不要改到
    rerenderDropTable();

    snowRows = cloneData(record.snows || []);
    rerenderSnowTable();

    extraCostRows = cloneData(record.extraCosts || []);
    rerenderExtraCostTable();

    lastSettlementResult = record.result;
    renderSettlementResult(record.result, record.members || getActiveMembers(), record.drops, record.snows, record.extraCosts);
    document.getElementById('btn-save-record').disabled   = false;
    document.getElementById('btn-delete-record').disabled = false;
    updateDraftButton();
    showToast("📂 已讀取歷史紀錄");
}

// ==========================================================================
// 🔐 管理員設定 Modal
// ==========================================================================
function openAdminPanel() {
    renderModalAdminList();
    renderModalMemberList();
    renderModalBossList();
    renderModalBossFilter();
    renderModalItemList();
    renderModalExtraItemList();
    renderModalBuffList();
    // 先切到和目前頁面有關的分頁
    switchAdminTab({ 'money-split': 'boss', 'equip-calc': 'buff' }[document.querySelector('.tab-content.active')?.id] || 'admin');
    document.getElementById('modal-admin-panel').classList.add('active');
}

function closeAdminPanel() {
    document.getElementById('modal-admin-panel').classList.remove('active');
}

function switchAdminTab(tab) {
    document.querySelectorAll('.admin-tab-content').forEach(el => el.style.display = 'none');
    document.getElementById(`admin-tab-${tab}`).style.display = 'block';
    document.querySelectorAll('.admin-tab-btn').forEach(btn => {
        btn.classList.remove('btn-blue');
        btn.classList.add('btn-gray');
    });
    document.querySelector(`.admin-tab-btn[data-tab="${tab}"]`).classList.remove('btn-gray');
    document.querySelector(`.admin-tab-btn[data-tab="${tab}"]`).classList.add('btn-blue');
}

function renderModalAdminList() {
    const el = document.getElementById('modal-admin-list');
    if (!el) return;
    if (adminKeycodes.length === 0) { el.innerHTML = '<div style="color:#666;font-size:13px;">尚無管理員</div>'; return; }
    el.innerHTML = adminKeycodes.map((kc, i) => `
        <div class="modal-list-item">
            <span>${escapeHtml(kc)}</span>
            <button class="del-btn modal-del-admin" data-index="${i}" style="margin:0;">✕</button>
        </div>
    `).join('');
    el.querySelectorAll('.modal-del-admin').forEach(btn => {
        btn.addEventListener('click', async () => {
            const idx = parseInt(btn.dataset.index);
            const kc  = adminKeycodes[idx];
            if (!confirm(`確定要移除管理員「${kc}」嗎？`)) return;
            adminKeycodes.splice(idx, 1);
            if (!(await saveSharedLists())) return;
            renderModalAdminList();
            showToast(`🗑 已移除管理員「${kc}」`);
        });
    });
}

async function addAdminKeycode() {
    const input = document.getElementById('new-admin-keycode');
    const kc    = input?.value.trim();
    if (!kc) { alert('請輸入 keycode！'); return; }
    if (adminKeycodes.includes(kc)) { alert('此 keycode 已是管理員！'); return; }
    adminKeycodes.push(kc);
    if (!(await saveSharedLists())) return;
    input.value = '';
    renderModalAdminList();
    showToast(`✅ 已新增管理員「${kc}」`);
}

function renderModalMemberList() {
    const el = document.getElementById('modal-member-list');
    if (!el) return;
    const validMembers = members.filter(m => m.name.trim() !== '');
    if (validMembers.length === 0) { el.innerHTML = '<div style="color:#666;font-size:13px;">尚無隊員</div>'; return; }
    el.innerHTML = validMembers.map((m, i) => `
        <div class="modal-list-item">
            <span>${escapeHtml(m.name)}</span>
            <span style="font-size:11px;color:#555;margin-right:auto;padding-left:6px;">${escapeHtml(m.id)}</span>
            <button class="del-btn modal-del-member" data-id="${escapeHtml(m.id)}" style="margin:0;">✕</button>
        </div>
    `).join('');
    el.querySelectorAll('.modal-del-member').forEach(btn => {
        btn.addEventListener('click', async () => {
            const targetId = btn.dataset.id;
            const target   = members.find(m => m.id === targetId);
            if (!target) return;
            if (!confirm(`確定要刪除隊員「${target.name}」嗎？`)) return;
            const prevMembers = members;
            members = members.filter(m => m.id !== targetId);
            renderMembers();
            if (!(await saveSharedLists())) { members = prevMembers; renderMembers(); renderModalMemberList(); return; }
            renderModalMemberList();
            showToast(`🗑 已刪除隊員「${target.name}」`);
        });
    });
}

function renderModalBossList() {
    const el = document.getElementById('modal-boss-list');
    if (!el) return;
    if (bossList.length === 0) { el.innerHTML = '<div style="color:#666;font-size:13px;">尚無王名單</div>'; return; }
    el.innerHTML = bossList.map((boss, i) => `
        <div class="modal-list-item" draggable="true" data-index="${i}" style="cursor:grab;">
            <span style="color:#aaa;margin-right:8px;">☰</span>
            <span style="flex:1;">${escapeHtml(boss)}</span>
            <button class="edit-btn modal-edit-boss" data-index="${i}" style="margin:0;margin-right:4px;">✏️</button>
            <button class="del-btn modal-del-boss" data-index="${i}" style="margin:0;">✕</button>
        </div>
    `).join('');

    let dragIdx = null;
    el.querySelectorAll('.modal-list-item').forEach(item => {
        item.addEventListener('dragstart', () => { dragIdx = parseInt(item.dataset.index); item.style.opacity = '0.5'; });
        item.addEventListener('dragend',   () => { item.style.opacity = '1'; });
        item.addEventListener('dragover',  (e) => { e.preventDefault(); item.style.background = '#333'; });
        item.addEventListener('dragleave', () => { item.style.background = '#252525'; });
        item.addEventListener('drop', async () => {
            item.style.background = '#252525';
            const dropIdx = parseInt(item.dataset.index);
            if (dragIdx === null || dragIdx === dropIdx) return;
            const moved = bossList.splice(dragIdx, 1)[0];
            bossList.splice(dropIdx, 0, moved);
            if (!(await saveSharedLists())) return;
            renderModalBossList();
            renderBossSelect();
            showToast('✅ 排序已儲存');
        });
    });

    // 編輯王名稱：同步更新 bossList 和 bossItemMap 的 key
    el.querySelectorAll('.modal-edit-boss').forEach(btn => {
        btn.addEventListener('click', async (e) => {
            e.stopPropagation();
            const idx     = parseInt(btn.dataset.index);
            const oldName = bossList[idx];
            const newName = prompt(`請輸入新的王名稱：`, oldName);
            if (!newName || !newName.trim() || newName.trim() === oldName) return;
            const trimmed = newName.trim();
            if (bossList.includes(trimmed)) { alert(`「${trimmed}」已存在！`); return; }
            // 更新 bossList
            bossList[idx] = trimmed;
            // 把舊 key 的物品搬到新 key，刪掉舊 key
            if (bossItemMap[oldName]) {
                bossItemMap[trimmed] = bossItemMap[oldName];
                delete bossItemMap[oldName];
            }
            if (!(await saveSharedLists())) return;
            // 登記中的王一起改（正在看舊紀錄時保留當時的名稱）
            if (currentHistoryIndex < 0) selectedBosses = selectedBosses.map(b => (b === oldName ? trimmed : b));
            renderBossSelect();
            renderModalBossList();
            renderModalBossFilter();
            renderModalItemList();
            showToast(`✅ 已將「${oldName}」改為「${trimmed}」`);
        });
    });

    el.querySelectorAll('.modal-del-boss').forEach(btn => {
        btn.addEventListener('click', async (e) => {
            e.stopPropagation();
            const idx      = parseInt(btn.dataset.index);
            const bossName = bossList[idx];
            if (!confirm(`確定要刪除「${bossName}」及其所有掉落物嗎？`)) return;
            bossList.splice(idx, 1);
            delete bossItemMap[bossName];
            if (!(await saveSharedLists())) return;
            renderBossSelect();
            renderModalBossList();
            renderModalBossFilter();
            renderModalItemList();
            showToast(`🗑 已刪除「${bossName}」`);
        });
    });
}

function renderModalBossFilter() {
    const sel = document.getElementById('modal-boss-filter');
    if (!sel) return;
    const cur = sel.value;
    sel.innerHTML = '<option value="">— 選擇王查看物品 —</option>' + `<option value="${ALL_BOSSES}" ${cur === ALL_BOSSES ? 'selected' : ''}>全部物品</option>`;
    bossList.forEach(b => { sel.innerHTML += `<option value="${escapeHtml(b)}" ${cur === b ? 'selected' : ''}>${escapeHtml(b)}</option>`; });
}

const ALL_BOSSES = '__all__'; // 篩選選單的「全部物品」

// 所有掉落物（依王的順序、去重複）
function getAllDropItems() {
    return [...new Set(bossList.flatMap(b => bossItemMap[b] || []))];
}

// 哪些王會掉這個物品
function getItemBosses(item) {
    return bossList.filter(b => (bossItemMap[b] || []).includes(item));
}

// 掉落物清單：同一個物品只存名稱，好幾隻王都有時一起改名、刪除
function renderModalItemList() {
    const el   = document.getElementById('modal-item-list');
    const boss = document.getElementById('modal-boss-filter')?.value;
    if (!el) return;
    document.getElementById('btn-pick-drops').style.display = boss && boss !== ALL_BOSSES ? '' : 'none'; // 選了某隻王才能勾選
    document.getElementById('btn-apply-order').style.display = (bossItemMap[boss] || []).length > 1 ? '' : 'none';
    if (!boss) { el.innerHTML = '<div style="color:#666;font-size:13px;">請先選擇王</div>'; return; }
    const isAll = boss === ALL_BOSSES;
    const items = isAll ? getAllDropItems() : (bossItemMap[boss] || []);
    if (items.length === 0) { el.innerHTML = `<div style="color:#666;font-size:13px;">${isAll ? '尚無掉落物' : '此王尚無掉落物'}</div>`; return; }
    // 選了某隻王才能拖曳排序（每隻王的順序各自獨立）
    el.innerHTML = items.map((item, i) => {
        const bosses = getItemBosses(item);
        const label  = bosses.length > 1 ? `${bosses.length} 隻王` : (isAll ? bosses[0] : '');
        return `
        <div class="modal-list-item" ${isAll ? '' : 'draggable="true" style="cursor:grab;"'} data-index="${i}">
            ${isAll ? '' : '<span class="modal-item-drag">☰</span>'}
            <span>${escapeHtml(item)}</span>
            <span class="modal-item-bosses" title="${escapeHtml(bosses.join('、'))}">${escapeHtml(label)}</span>
            <button class="edit-btn modal-edit-item" data-index="${i}" style="margin:0;">✏️</button>
            <button class="del-btn modal-del-item" data-index="${i}" style="margin:0;">✕</button>
        </div>`;
    }).join('');

    el.querySelectorAll('.modal-edit-item').forEach(btn => btn.addEventListener('click', () => openDropItemModal(items[btn.dataset.index])));
    el.querySelectorAll('.modal-del-item').forEach(btn => btn.addEventListener('click', () => deleteDropItem(items[btn.dataset.index])));
    if (isAll) return;

    let dragIdx = null;
    el.querySelectorAll('.modal-list-item').forEach(item => {
        item.addEventListener('dragstart', () => { dragIdx = parseInt(item.dataset.index); item.style.opacity = '0.5'; });
        item.addEventListener('dragend',   () => { item.style.opacity = '1'; });
        item.addEventListener('dragover',  (e) => { e.preventDefault(); item.style.background = '#333'; });
        item.addEventListener('dragleave', () => { item.style.background = '#252525'; });
        item.addEventListener('drop', async () => {
            item.style.background = '#252525';
            const dropIdx = parseInt(item.dataset.index);
            if (dragIdx === null || dragIdx === dropIdx) return;
            const moved = bossItemMap[boss].splice(dragIdx, 1)[0];
            bossItemMap[boss].splice(dropIdx, 0, moved);
            if (!(await saveSharedLists())) return;
            renderModalItemList();
            renderAllDropItemSelects();
            showToast('✅ 排序已儲存');
        });
    });
}

// ----- 勾選掉落物視窗：選一隻王，一次勾選多個物品 -----
let pickDropsBoss  = '';  // 正在設定的王
let pickDropsOrder = [];  // 從其他王複製來的物品，加入時照那隻王的順序排

function openPickDropsModal() {
    if (!isAdmin) return;
    pickDropsBoss  = document.getElementById('modal-boss-filter').value;
    pickDropsOrder = [];
    const own    = bossItemMap[pickDropsBoss] || [];
    const others = getAllDropItems().filter(item => !own.includes(item));
    document.getElementById('pick-drops-title').innerText = `${pickDropsBoss} 的掉落物`;
    document.getElementById('pick-drops-copy').innerHTML = '<option value="">— 複製其他王的掉落物 —</option>'
        + bossList.filter(b => b !== pickDropsBoss && bossItemMap[b]?.length > 0).map(b => `<option value="${escapeHtml(b)}">${escapeHtml(b)}</option>`).join('');
    // 已經有的排前面並先打勾
    document.getElementById('pick-drops-list').innerHTML = [...own, ...others].map(item => `
        <label><input type="checkbox" data-item="${escapeHtml(item)}" ${own.includes(item) ? 'checked' : ''}> ${escapeHtml(item)}</label>
    `).join('') || '<div style="color:#666;font-size:13px;">尚無掉落物，請先按「+ 新增物品」</div>';
    updatePickDropsCount();
    document.getElementById('modal-pick-drops').classList.add('active');
}

function closePickDropsModal() { document.getElementById('modal-pick-drops').classList.remove('active'); }

function getPickedDrops() {
    return [...document.querySelectorAll('#pick-drops-list input:checked')].map(c => c.dataset.item);
}

function updatePickDropsCount() {
    document.getElementById('pick-drops-count').innerText = `已勾選 ${getPickedDrops().length} 個`;
}

// 把其他王的掉落物也勾起來（原本勾選的保留）
function copyDropsFromBoss(e) {
    const items = bossItemMap[e.target.value] || [];
    document.querySelectorAll('#pick-drops-list input').forEach(c => { if (items.includes(c.dataset.item)) c.checked = true; });
    pickDropsOrder = [...pickDropsOrder, ...items];
    e.target.value = '';
    updatePickDropsCount();
}

async function savePickDropsModal() {
    if (!isAdmin) return;
    if (!bossList.includes(pickDropsBoss)) { alert(`「${pickDropsBoss}」已改名或刪除，請重新開啟！`); closePickDropsModal(); return; }
    const picked = getPickedDrops();
    const own    = bossItemMap[pickDropsBoss] || [];
    // 原本的順序不變，新勾選的接在最後面
    const order  = [...new Set([...own, ...pickDropsOrder, ...picked])];
    // 取消勾選後，沒有任何王會掉的物品等於刪除，先確認
    const gone   = own.filter(item => !picked.includes(item) && getItemBosses(item).length === 1);
    if (gone.length > 0 && !confirm(`只有「${pickDropsBoss}」會掉以下物品，取消勾選後就會刪除：\n${gone.join('、')}\n\n確定要儲存嗎？`)) return;
    bossItemMap[pickDropsBoss] = order.filter(item => picked.includes(item));
    if (!(await saveSharedLists())) return;
    closePickDropsModal();
    renderAllDropItemSelects();
    renderModalItemList();
    showToast(`✅ 已儲存「${pickDropsBoss}」的掉落物`);
}

// ----- 套用順序到其他王 -----
let applyOrderBoss = ''; // 作為範本的王

// 照範本的順序重排：只對調兩邊都有的物品，那隻王自己才有的留在原位
function applyItemOrder(list, template) {
    const common = template.filter(item => list.includes(item));
    let n = 0;
    return [...new Set(list)].map(item => (common.includes(item) ? common[n++] : item));
}

function openApplyOrderModal() {
    if (!isAdmin) return;
    applyOrderBoss = document.getElementById('modal-boss-filter').value;
    const template = bossItemMap[applyOrderBoss] || [];
    // 只列出順序會改變的王
    const targets  = bossList.filter(b => b !== applyOrderBoss && !isSameData(applyItemOrder(bossItemMap[b] || [], template), bossItemMap[b] || []));
    if (targets.length === 0) { alert(`其他王和「${applyOrderBoss}」相同的物品，已經是這個順序了！`); return; }
    document.getElementById('apply-order-title').innerText = `套用「${applyOrderBoss}」的順序`;
    document.getElementById('apply-order-list').innerHTML = targets.map(b => `
        <label><input type="checkbox" data-boss="${escapeHtml(b)}" checked> ${escapeHtml(b)}</label>
    `).join('');
    document.getElementById('modal-apply-order').classList.add('active');
}

function closeApplyOrderModal() { document.getElementById('modal-apply-order').classList.remove('active'); }

async function saveApplyOrderModal() {
    if (!isAdmin) return;
    const bosses   = [...document.querySelectorAll('#apply-order-list input:checked')].map(c => c.dataset.boss).filter(b => bossItemMap[b]);
    const template = bossItemMap[applyOrderBoss] || [];
    if (bosses.length === 0) { alert('請至少勾選一隻王！'); return; }
    bosses.forEach(b => { bossItemMap[b] = applyItemOrder(bossItemMap[b], template); });
    if (!(await saveSharedLists())) return;
    closeApplyOrderModal();
    renderAllDropItemSelects();
    renderModalItemList();
    showToast(`✅ 已套用順序到 ${bosses.length} 隻王`);
}

// ----- 新增／修改掉落物視窗 -----
let editingDropItem = null; // 正在修改的物品名稱，null = 新增

function openDropItemModal(item = null) {
    if (!isAdmin) return;
    editingDropItem = item;
    const filter  = document.getElementById('modal-boss-filter').value;
    const checked = item ? getItemBosses(item) : [filter]; // 新增時先勾目前篩選的王
    document.getElementById('drop-item-title').innerText = item ? '修改掉落物' : '新增掉落物';
    document.getElementById('drop-item-name').value = item || '';
    document.getElementById('drop-item-bosses').innerHTML = bossList.map(b => `
        <label><input type="checkbox" data-boss="${escapeHtml(b)}" ${checked.includes(b) ? 'checked' : ''}> ${escapeHtml(b)}</label>
    `).join('');
    document.getElementById('modal-drop-item').classList.add('active');
    if (!item) document.getElementById('drop-item-name').focus();
}

function closeDropItemModal() {
    document.getElementById('modal-drop-item').classList.remove('active');
    editingDropItem = null;
}

// 全選；已經全選時改成全部取消
function toggleAllChecks(listId) {
    const boxes = [...document.querySelectorAll(`#${listId} input`)];
    const on = boxes.some(c => !c.checked);
    boxes.forEach(c => { c.checked = on; });
}

async function saveDropItemModal() {
    if (!isAdmin) return;
    const oldName = editingDropItem;
    const newName = document.getElementById('drop-item-name').value.trim();
    const bosses  = [...document.querySelectorAll('#drop-item-bosses input:checked')].map(c => c.dataset.boss);
    if (!newName) { alert('請輸入物品名稱！'); return; }
    if (bosses.length === 0) { alert('請至少勾選一隻會掉這個物品的王！'); return; }
    const isMerge = newName !== oldName && getAllDropItems().includes(newName);
    if (isMerge && !oldName) { alert(`「${newName}」已存在，請在清單按 ✏️ 修改！`); return; }
    if (isMerge && !confirm(`「${newName}」已存在，要把「${oldName}」合併進去嗎？`)) return;

    bossList.forEach(b => {
        const list = bossItemMap[b] || [];
        const want = bosses.includes(b) || (isMerge && list.includes(newName)); // 合併時保留原本就有的王
        const at   = oldName ? list.indexOf(oldName) : -1;
        // 改名時留在原來的位置
        let next = at >= 0 && want && !list.includes(newName) ? list.map((v, i) => (i === at ? newName : v)) : list.filter(v => v !== oldName || (v === newName && want));
        if (want && !next.includes(newName)) next = [...next, newName];
        if (bossItemMap[b] || next.length > 0) bossItemMap[b] = next;
    });
    if (oldName && oldName !== newName) renameItemAliases(oldName, newName);

    if (!(await saveSharedLists())) return;
    // 登記中的物品一起改名（正在看舊紀錄時保留當時的名稱）
    if (oldName && currentHistoryIndex < 0) dropRows.forEach(row => { if (row.item === oldName) row.item = newName; });
    closeDropItemModal();
    rerenderDropTable();
    renderModalItemList();
    showToast(!oldName ? `✅ 已新增「${newName}」` : isMerge ? `✅ 已合併到「${newName}」` : '✅ 已儲存');
}

// 物品改名時，截圖名稱的對應跟著改；截圖上如果就是舊名稱，也對應到新名稱
function renameItemAliases(oldName, newName) {
    Object.keys(itemAliases).forEach(k => { if (itemAliases[k] === oldName) itemAliases[k] = newName; });
    const oldKey = normalizeItemName(oldName);
    if (findAliasKeys(oldKey).length === 0) itemAliases[oldKey] = newName;
    // 和新名稱同名的不用記
    findAliasKeys(normalizeItemName(newName)).forEach(k => { if (itemAliases[k] === newName) delete itemAliases[k]; });
}

async function deleteDropItem(item) {
    if (!isAdmin) return;
    const bosses = getItemBosses(item);
    const note   = bosses.length > 1 ? `\n以下 ${bosses.length} 隻王都會移除：${bosses.join('、')}\n\n只想從其中幾隻移除，請按 ✏️ 取消勾選。` : '';
    if (!confirm(`確定要刪除「${item}」嗎？${note}`)) return;
    bosses.forEach(b => { bossItemMap[b] = bossItemMap[b].filter(v => v !== item); });
    if (!(await saveSharedLists())) return;
    renderAllDropItemSelects();
    renderModalItemList();
    showToast('🗑 已刪除物品');
}

// 額外花費項目管理（排序、改名、刪除）
function renderModalExtraItemList() {
    const el = document.getElementById('modal-extra-item-list');
    if (!el) return;
    if (extraCostItems.length === 0) { el.innerHTML = '<div style="color:#666;font-size:13px;">尚無自訂項目</div>'; return; }
    el.innerHTML = extraCostItems.map((item, i) => `
        <div class="modal-list-item" draggable="true" data-index="${i}" style="cursor:grab;">
            <span style="color:#aaa;margin-right:8px;">☰</span>
            <span style="flex:1;">${escapeHtml(item)}</span>
            <button class="edit-btn modal-edit-extra-item" data-index="${i}" style="margin:0;">✏️</button>
            <button class="del-btn modal-del-extra-item" data-index="${i}" style="margin:0;">✕</button>
        </div>
    `).join('');

    let dragIdx = null;
    el.querySelectorAll('.modal-list-item').forEach(item => {
        item.addEventListener('dragstart', () => { dragIdx = parseInt(item.dataset.index); item.style.opacity = '0.5'; });
        item.addEventListener('dragend',   () => { item.style.opacity = '1'; });
        item.addEventListener('dragover',  (e) => { e.preventDefault(); item.style.background = '#333'; });
        item.addEventListener('dragleave', () => { item.style.background = '#252525'; });
        item.addEventListener('drop', async () => {
            item.style.background = '#252525';
            const dropIdx = parseInt(item.dataset.index);
            if (dragIdx === null || dragIdx === dropIdx) return;
            const moved = extraCostItems.splice(dragIdx, 1)[0];
            extraCostItems.splice(dropIdx, 0, moved);
            if (!(await saveSharedLists())) return;
            renderModalExtraItemList();
            showToast('✅ 排序已儲存');
        });
    });

    el.querySelectorAll('.modal-edit-extra-item').forEach(btn => {
        btn.addEventListener('click', async (e) => {
            e.stopPropagation();
            const idx     = parseInt(btn.dataset.index);
            const oldName = extraCostItems[idx];
            const trimmed = prompt('請輸入新的項目名稱：', oldName)?.trim();
            if (!trimmed || trimmed === oldName) return;
            if (extraCostItems.includes(trimmed)) { alert(`「${trimmed}」已存在！`); return; }
            extraCostItems[idx] = trimmed;
            if (!(await saveSharedLists())) return;
            // 登記中的項目一起改名（正在看舊紀錄時保留當時的名稱）
            if (currentHistoryIndex < 0) extraCostRows.forEach(row => { if (row.item === oldName) row.item = trimmed; });
            rerenderExtraCostTable();
            renderModalExtraItemList();
            showToast(`✅ 已將「${oldName}」改為「${trimmed}」`);
        });
    });

    el.querySelectorAll('.modal-del-extra-item').forEach(btn => {
        btn.addEventListener('click', async (e) => {
            e.stopPropagation();
            const idx  = parseInt(btn.dataset.index);
            const name = extraCostItems[idx];
            if (!confirm(`確定要刪除項目「${name}」嗎？`)) return;
            extraCostItems.splice(idx, 1);
            if (!(await saveSharedLists())) return;
            renderModalExtraItemList();
            showToast(`🗑 已刪除「${name}」`);
        });
    });
}

// ----- 常用 buff（DPM 估算「＋ 常用」的清單） -----
function renderModalBuffList() {
    const el = document.getElementById('modal-buff-list');
    if (!el) return;
    const list = getBuffPresets();
    el.innerHTML = list.map((x, i) => `
        <div class="modal-list-item" draggable="true" data-index="${i}" style="cursor:grab;">
            <span class="modal-item-drag">☰</span>
            <span>${escapeHtml(x.n)}<small>${escapeHtml(buffPresetText(x))}</small></span>
            <button class="edit-btn" data-edit="${escapeHtml(x.id)}" aria-label="修改">✏️</button>
            <button class="del-btn" data-del="${escapeHtml(x.id)}" aria-label="刪除" style="margin:0;">✕</button>
        </div>
    `).join('') || '<div style="color:#666;font-size:13px;">尚無常用 buff</div>';

    let dragIdx = null;
    el.querySelectorAll('.modal-list-item').forEach(item => {
        item.addEventListener('dragstart', () => { dragIdx = parseInt(item.dataset.index); item.style.opacity = '0.5'; });
        item.addEventListener('dragend',   () => { item.style.opacity = '1'; });
        item.addEventListener('dragover',  (e) => { e.preventDefault(); item.style.background = '#333'; });
        item.addEventListener('dragleave', () => { item.style.background = '#252525'; });
        item.addEventListener('drop', async () => {
            item.style.background = '#252525';
            const dropIdx = parseInt(item.dataset.index);
            if (dragIdx === null || dragIdx === dropIdx) return;
            const next = [...getBuffPresets()];
            next.splice(dropIdx, 0, next.splice(dragIdx, 1)[0]);
            if (await saveBuffPresets(next)) showToast('✅ 排序已儲存');
        });
    });
}

// 清單上的說明，例如「爆擊率 +20%、最大爆傷 +30%」
function buffPresetText(x) {
    return [
        ...DPM_BUFF.filter(k => x[k]).map(k => `${eqBare(DPM_F[k][0])} +${x[k]}${DPM_F[k][0].endsWith('%') ? '%' : ''}`),
        x.l ? `持續 ${x.l} 秒` : '', x.c ? `冷卻 ${x.c} 秒` : '', x.in ? '已計入' : '',
    ].filter(Boolean).join('、');
}

// 存到雲端，成功回傳 true；失敗就還原
async function saveBuffPresets(next) {
    if (!isAdmin) return false;
    if (!buffPresetsReady) { alert('常用 buff 還沒從雲端載入成功，請重新整理頁面再試。'); return false; }
    const old = buffPresets;
    buffPresets = next;
    try {
        await buffStore.save();
        return true;
    } catch (e) {
        console.error('常用 buff 儲存失敗：', e);
        buffPresets = old;
        alert('❌ 儲存失敗，變更未生效：' + e.message);
        return false;
    } finally {
        dpmPresetsChanged();
    }
}

let editingBuff = null; // 正在修改的常用 buff 的 id，null = 新增
function openBuffModal(id = null) {
    if (!isAdmin) return;
    editingBuff = id;
    const x = getBuffPresets().find(p => p.id === id) || {};
    document.getElementById('buff-title').innerText = id ? '修改常用 buff' : '新增常用 buff';
    document.getElementById('buff-name').value = x.n || '';
    document.getElementById('buff-in').value = x.in ? '1' : '';
    const field = (k, name, hint = '') => `<label>${name}<input type="number" inputmode="decimal" min="0" class="cloud-input" data-buff="${k}" value="${escapeHtml(x[k] ?? '')}" placeholder="${hint}"></label>`;
    document.getElementById('buff-fields').innerHTML = DPM_BUFF.map(k => field(k, k === 'mw' ? '楓葉祝福 %（只乘基礎屬性）' : DPM_F[k][0])).join('');
    document.getElementById('buff-time').innerHTML = field('l', '持續幾秒', '常駐') + field('c', '冷卻幾秒');
    document.getElementById('modal-buff').classList.add('active');
    if (!id) document.getElementById('buff-name').focus();
}
function closeBuffModal() {
    document.getElementById('modal-buff').classList.remove('active');
    editingBuff = null;
}

async function saveBuffModal() {
    if (!isAdmin) return;
    const list = getBuffPresets(), name = document.getElementById('buff-name').value.trim();
    if (!name) { alert('請輸入名稱！'); return; }
    if (list.some(x => x.n === name && x.id !== editingBuff)) { alert(`「${name}」已存在！`); return; }
    const x = { id: editingBuff || generateId(), n: name };
    if (document.getElementById('buff-in').value) x.in = 1;
    document.querySelectorAll('#modal-buff [data-buff]').forEach(el => { const v = parseFloat(el.value); if (v > 0) x[el.dataset.buff] = v; });
    if (!DPM_BUFF.some(k => x[k])) { alert('請至少填一種能力！'); return; }
    if (!editingBuff && list.length >= 50) { alert('常用 buff 最多 50 個！'); return; }
    const added = !editingBuff;
    if (!(await saveBuffPresets(added ? [...list, x] : list.map(p => (p.id === x.id ? x : p))))) return;
    closeBuffModal();
    showToast(added ? `✅ 已新增「${name}」` : '✅ 已儲存');
}

async function onBuffListClick(e) {
    const { edit, del } = e.target.closest('button')?.dataset || {};
    if (edit) { openBuffModal(edit); return; }
    const x = del && getBuffPresets().find(p => p.id === del);
    if (!x || !confirm(`確定要刪除「${x.n}」嗎？已經加到角色裡的不受影響。`)) return;
    if (await saveBuffPresets(getBuffPresets().filter(p => p.id !== del))) showToast(`🗑 已刪除「${x.n}」`);
}

// ==========================================================================
// ⚔️ 裝備計算
// 流程：「更新角色」整組填完 → 存成角色數值（eq-W、eq-P…隱藏欄位）→ 由面板數字反推三種 % → 算能力價值、換算、裝備比較
// ==========================================================================
// 更新角色時一起換掉的欄位（畫面輸入框 id 為 eq-n-*，採用後存在 eq-*）
const EQ_CHAR = ['W','B','SB','X','Y','P','Pmin','M','S','S2','Moff','Soff','P1'];
// 更新角色時要重抄、會先清空的欄位，依步驟排列（前一步填完才能填下一步）
const EQ_STEPS = [['B'],['P','Pmin','M','S','S2'],['Moff','Soff'],['P1']];
const EQ_CAL = ['cx','cp','cs','csp','call','ca','cap','cm','cS','cP'];
const EQ_CAL_AFTER = ['cm','cS','cP']; // 脫掉後的面板，至少要填一格才算一次校正
const EQ_CAL_LIMIT = 5; // 最多校正幾件
const EQ_CAL_NAMES = { cx: '主屬性', cp: '主屬性 %', cs: '副屬性', csp: '副屬性 %', call: '全屬性 %', ca: '攻擊力', cap: '攻擊力 %' };
// 能力價值：[代號, 名稱, 增加 1 單位的能力差異, 預設數量]
// 副屬影響很小、全屬性 % 幾乎等於主屬 %，所以能力價值和能力換算都不列；裝備比較（EQ_CMP）仍保留
const EQ_ROWS = [
    ['atk',  '攻擊力',      { A: 1 },         10],
    ['main', '主屬性',        { M: 1 },         10],
    ['mainp','主屬性 %',      { Mp: 1 },        9],
    ['ap',   '攻擊力 %',    { Ap: 1 },        9],
    ['d',    '總傷害 %',    { D: 1 },         9],
    ['bd',   'BOSS 傷害 %', { BD: 1 },        30],
    ['cr',   '爆擊率 %',    { cr: 1 },        10],
    ['cmin', '最小爆傷 %',  { cmin: 1 },      10],
    ['cmax', '最大爆傷 %',  { cmax: 1 },      10],
    ['ied',  '無視防禦 %',  null,             30], // 無視是相乘，不是線性，另外處理
];
const EQ_CMP = [['A','攻擊力'],['Ap','攻擊力 %'],['M','主屬性'],['Mp','主屬性 %'],['S','副屬性'],['all','全屬性 %'],['D','總傷害 %'],['BD','BOSS 傷害 %'],['cr','爆擊率 %'],['cmin','最小爆傷 %'],['cmax','最大爆傷 %'],['ied','無視防禦 %']];
const EQ_COLS = { N: '目前穿的', A: '裝備 A', B: '裝備 B' };
const EQ_CMP_IDS = Object.keys(EQ_COLS).flatMap(c => EQ_CMP.map(r => `${c}-${r[0]}`));
// 每個角色分開記的欄位（更新角色填到一半的內容不存）
const EQ_CHAR_IDS = [...EQ_CHAR, 'cals', ...EQ_CAL, 'D','BD','cr','cmin','cmax','ied','ph','php','phh','phr','phw','dpm','cards', ...EQ_CMP_IDS];
// 跟著個人設定存檔的欄位：全部角色（chars）加上所有角色共用的設定
const EQ_SAVE_IDS = ['chars','cur','mode','def','curse', ...EQ_ROWS.map(r => `amt-${r[0]}`)].map(id => 'eq-' + id);
const EQ_CHAR_LIMIT = 10;

const eqEl  = id => document.getElementById('eq-' + id);
const eqNum = id => parseFloat(eqEl(id).value) || 0;
const eqHas = id => eqEl(id).value.trim() !== '';
let eqEditing = false; // 是否正在填「更新角色」
let eqChars   = [{ name: '角色 1', v: {} }]; // 全部角色，v 只放有填的欄位
let eqCur     = 0;     // 目前角色的順序
let eqCalAuto = true;  // 換角色或更新角色後，由程式決定校正區塊要不要展開（之後由使用者自己開關）
let eqNaming  = '';    // 名稱輸入列的用途：'add' 新增、'rename' 改名、'' 沒開

// ===== 計算核心（公式只集中在這裡） =====
// 屬性 =（基礎 ×（1 + 楓祝%）+ 裝備固定值）×（1 + 屬性%），面板捨去小數
const eqPanelStat = (B, X, E, p) => (B * (100 + X) + 100 * E) * (100 + p) / 10000;
// 表攻 = 攻擊力 ×（1 + 攻擊%）× 武器係數 ×（主屬 × 4 + 副屬）÷ 100，面板四捨五入
const eqPanelAtk  = (A, a, c, st) => A * (100 + a) / 100 * c * st / 100;
const EQ_ATK_TOL  = 0.00003; // 表攻容許誤差 0.003%：實測面板偶爾比公式高 1～2，原因不明
const eqFloor     = v => Math.floor(v + 1e-9);

// 列出所有符合面板數字的屬性 %；cals = 每次校正的條件（x 固定值、p 加的 %、m 脫掉後的面板）
function eqSolveStat(B, X, on, off, cals) {
    const list = [];
    for (let p = 0; p <= 400; p++) {
        const e0 = Math.floor(off * 100 / (100 + p)) - B;
        for (let E = Math.max(0, e0 - 1); E <= e0 + 2; E++) {
            if (eqFloor(eqPanelStat(B, 0, E, p)) !== off || eqFloor(eqPanelStat(B, X, E, p)) !== on) continue;
            const w = cals.map(k => eqPanelStat(B, X, E - k.x, p - k.p)); // 脫掉各件校正裝備後的屬性
            if (cals.some((k, i) => p < k.p || (k.m !== null && eqFloor(w[i]) !== k.m))) continue;
            list.push({ p, v: eqPanelStat(B, X, E, p), w });
        }
    }
    return list;
}

// 由角色數值 c 反推主屬 %、副屬 %、攻擊力 %，回傳所有可能的組合；cals 是校正紀錄，每一件都要符合
function eqSolve(c, cals) {
    const n = (k, id) => parseFloat(k[id]) || 0, after = (k, id) => (k[id] === undefined ? null : n(k, id));
    const mains = eqSolveStat(c.B,  c.X, c.M, c.Moff, cals.map(k => ({ x: n(k, 'cx'), p: n(k, 'cp')  + n(k, 'call'), m: after(k, 'cm') })));
    const subs  = eqSolveStat(c.SB, c.X, c.S, c.Soff, cals.map(k => ({ x: n(k, 'cs'), p: n(k, 'csp') + n(k, 'call'), m: after(k, 'cS') })));
    const s2 = c.S2 ? c.S2 + 0.5 : 0; // 第二副屬只有面板整數，取中間值
    const sign = c.P1 < c.P ? -1 : 1; // 表攻變低 = 關掉技能；變高 = 喝藥水
    const out = [];
    for (const m of mains) for (const s of subs) {
        const st = 4 * m.v + s.v + s2, tol = (s2 ? 0.5 : 0) / st + EQ_ATK_TOL;
        const near = (A, a, stat, v) => Math.abs(eqPanelAtk(A, a, c.W, stat) - v) <= 0.5 + v * tol + 1e-6;
        for (let a = 0; a <= 200; a++) {
            const e = Math.round(c.P / eqPanelAtk(1, a, c.W, st));
            for (const A of [e - 1, e, e + 1]) {
                if (!near(A, a, st, c.P) || !near(A + sign * c.Y, a, st, c.P1)) continue;
                if (cals.some((k, i) => k.cP !== undefined && (a < n(k, 'cap') || !near(A - n(k, 'ca'), a - n(k, 'cap'), 4 * m.w[i] + s.w[i] + s2, n(k, 'cP'))))) continue;
                out.push({ p: m.p, ps: s.p, a, A, M: m.v, S: s.v, S2: s2, st });
            }
        }
    }
    return { mains, subs, out };
}

// 剩餘防禦倍率：降魔咒等於多一條無視（技能的無視已算在面板裡）
const eqIedLeft = v => (1 - v / 100) * (1 - eqNum('curse') / 100);
// 面板無視只顯示整數，不確定是捨去或四捨五入，所以 73 視為 72.5～74；填小數或 0 就當作精確值
function eqIedRange() {
    const v = eqNum('ied');
    return v > 0 && v < 100 && Number.isInteger(v) ? [v - 0.5, Math.min(100, v + 1)] : [v];
}
// 爆傷填遊戲面板的數字（156 = 多 56%），自動減 100；沒填用基礎值。小於 100 視為已經減過
function eqCritDmg(id, base) {
    const v = eqHas(id) ? eqNum(id) : base;
    return v >= 100 ? v - 100 : v;
}

// 加上能力差異 d 之後的 [表攻倍率, 總輸出倍率]
function eqRatio(o, d) {
    const g = k => d[k] || 0;
    const boss = eqEl('mode').value === 'boss';
    const st = 4 * (o.M / (100 + o.p) * 100 + g('M')) * (100 + o.p + g('Mp')) / 100
             + (o.S / (100 + o.ps) * 100 + g('S')) * (100 + o.ps + g('Sp')) / 100 + o.S2;
    const atk = (o.A + g('A')) * (100 + o.a + g('Ap')) * st / (o.A * (100 + o.a) * o.st);
    const D  = eqNum('D') + (boss ? eqNum('BD') : 0), dD = g('D') + (boss ? g('BD') : 0);
    const crit = (r, a, b) => 1 + Math.min(100, Math.max(0, r)) / 100 * (a + b) / 200;
    const cr = eqNum('cr'), lo = eqCritDmg('cmin', 120), hi = eqCritDmg('cmax', 150);
    const dmg = (100 + D + dD) / (100 + D) * crit(cr + g('cr'), lo + g('cmin'), hi + g('cmax')) / crit(cr, lo, hi);
    // 無視防禦：每一條各自相乘（30% + 30% = 51%），IR = 剩餘防禦的倍率
    const def = boss ? eqNum('def') / 100 : 0, left = eqIedLeft(o.ied ?? eqNum('ied'));
    const now = 1 - def * left, next = 1 - def * Math.min(1, left * (d.IR ?? 1));
    return [atk, atk * dmg * (def ? (now > 0 ? Math.max(0, next) / now : NaN) : 1)];
}

// ===== 幻影俠盜（「我的角色」勾選後，能力價值、換算、裝備比較才用；DPM 估算用自己填的技能，不受影響） =====
// 爆擊會多出死神卡牌，堆滿 40 張放審判，審判有 25% 機率抽到幸運卡牌（爆擊率 +20%）。兩招不會再升級，數字固定
const EQ_PH = { card: 200, hit: 200, hits: 10, need: 40, odds: 25, cr: 20, sec: 30 };
const eqPhOn = () => eqNum('ph') > 0 && ['php','phh','phr'].every(k => eqNum(k) > 0);
// 爆擊率、爆傷是這樣時，主要技能加卡牌和審判的傷害（只用來比倍率）。計算用 DPM 估算的 dpmCalc，兩邊才會一致
function eqPhValue(cr, lo, hi) {
    const buff = { t: 'buff', on: 1, u: 1, l: EQ_PH.sec }, base = Math.min(100, Math.max(0, cr));
    const effOf = Object.assign(up => {
        const crit = (base + (up.get(buff) || 0) * Math.min(EQ_PH.cr, 100 - base)) / 100; // 超過 100% 的爆擊率沒有用
        return () => ({ unit: 1 + crit * (lo + hi) / 200, crit });
    }, { on: [buff] });
    return dpmCalc(1, effOf, [
        { t: 'main', on: 1, p: eqNum('php'), h: eqNum('phh'), r: eqNum('phr') },
        { t: 'proc', k: 1, p: EQ_PH.card },
        { t: 'proc', g: 1, p: EQ_PH.hit, h: EQ_PH.hits, z: EQ_PH.need, b: 1, e: EQ_PH.odds, w: eqNum('phw') },
    ]).total;
}
// 和 eqRatio 一樣，但有勾幻影俠盜時把卡牌和審判算進總輸出。卡牌只受爆擊影響，其他能力的倍率不變
function eqTotal(o, d) {
    if (!eqPhOn() || !['cr','cmin','cmax'].some(k => d[k])) return eqRatio(o, d);
    const [atk, rest] = eqRatio(o, { ...d, cr: 0, cmin: 0, cmax: 0 });
    const cr = eqNum('cr'), lo = eqCritDmg('cmin', 120), hi = eqCritDmg('cmax', 150);
    return [atk, rest * eqPhValue(cr + (d.cr || 0), lo + (d.cmin || 0), hi + (d.cmax || 0)) / eqPhValue(cr, lo, hi)];
}
// 可以一鍵帶入的主要技能：DPM 估算裡傷害 % 和每秒幾次都有填的。計算只看三格，按鈕只是把數字填進去
const eqPhSkills = () => dpm.list.filter(s => s.t === 'main' && parseFloat(s.p) > 0 && parseFloat(s.r) > 0);
const eqPhVals = s => [['php', s.p], ['phh', parseFloat(s.h) > 0 ? s.h : 1], ['phr', s.r]]; // 打幾下沒填當作 1
const eqPhSame = s => eqPhVals(s).every(([id, v]) => eqNum(id) === parseFloat(v)); // 三格的數字和這一招一樣
const eqPhFill = s => eqPhVals(s).forEach(([id, v]) => { eqEl(id).value = v; });
// 勾選框、按鈕、說明文字跟著目前角色更新
function renderEquipPh() {
    const on = eqNum('ph') > 0;
    document.querySelectorAll('[data-ph]').forEach(el => { el.checked = eqNum(el.dataset.ph) > 0; });
    ['ph-box', 'ph-wait'].forEach(id => { eqEl(id).style.display = on ? '' : 'none'; });
    eqEl('ph-msg').textContent = on && !eqPhOn() ? '三格都要填，才會開始計算。' : '';
    const skills = eqPhSkills(), pick = eqEl('ph-pick'), same = skills.find(eqPhSame);
    const html = skills.map((s, i) => `<button type="button" data-ph-skill="${i}">${escapeHtml(String(s.n || '沒有名稱'))}</button>`).join('');
    if (pick.dataset.html !== html) { pick.innerHTML = html; pick.dataset.html = html; } // 技能有變才重畫，按完焦點才不會跑掉
    [...pick.children].forEach((b, i) => b.setAttribute('aria-pressed', skills[i] === same));
    eqEl('ph-skills').style.display = skills.length ? '' : 'none';
    eqEl('ph-how').style.display = skills.length ? 'none' : ''; // 有按鈕就不用說明要填主要技能
    document.querySelectorAll('[data-ph-on]').forEach(el => {
        el.style.display = eqPhOn() ? '' : 'none';
        el.textContent = `已包含死神卡牌和審判${same?.n ? `（${same.n}）` : ''}`;
    });
}
// 勾選幻影俠盜或審判的放法；第一次勾選時，帶入 DPM 估算目前的主要技能
function eqPhCheck(el) {
    eqEl(el.dataset.ph).value = el.checked ? 1 : '';
    const s = eqPhSkills().find(x => x.on) || eqPhSkills()[0];
    if (el.dataset.ph === 'ph' && el.checked && s && !['php','phh','phr'].some(eqHas)) eqPhFill(s);
}

// 從「目前穿的」換成裝備 c 的能力差異
function eqDiff(c) {
    const g = (col, k) => eqNum(`${col}-${k}`), d = {};
    ['A','Ap','M','S','D','BD','cr','cmin','cmax'].forEach(k => { d[k] = g(c, k) - g('N', k); });
    d.Mp = g(c, 'Mp') + g(c, 'all') - g('N', 'Mp') - g('N', 'all');
    d.Sp = g(c, 'all') - g('N', 'all');
    d.IR = (1 - g(c, 'ied') / 100) / Math.max(1e-9, 1 - g('N', 'ied') / 100);
    return d;
}

// ===== 多角色 =====
// 把畫面上的數字寫回目前角色，再存進要存檔的隱藏欄位
function eqSyncChar() {
    const v = {};
    EQ_CHAR_IDS.forEach(id => { if (eqHas(id)) v[id] = eqEl(id).value; });
    eqChars[eqCur].v = v;
    eqEl('chars').value = JSON.stringify(eqChars);
    eqEl('cur').value = eqCur;
}

// 切換到某個角色：把該角色的數字放到畫面上
function eqShowChar(i) {
    eqCur = Math.min(Math.max(0, i), eqChars.length - 1);
    EQ_CHAR_IDS.forEach(id => { eqEl(id).value = eqChars[eqCur].v[id] ?? ''; });
    eqEditing = false;
    eqNaming = '';
    eqCalAuto = true;
    dpmDiff = dpmWas = null; // 換了角色，不能再和上一個比
    dpmLoad();
    cardLoad();
    renderEquip();
}

// 載入個人設定後，換成設定裡的角色；內容壞掉時保留目前的
function eqRestoreChars() {
    let list = null;
    try { list = JSON.parse(eqEl('chars').value); } catch (e) { console.error('角色資料還原失敗', e); }
    if (Array.isArray(list) && list.length) eqChars = list.map(c => ({ name: String(c?.name || '未命名'), v: c?.v || {} }));
    eqShowChar(parseInt(eqEl('cur').value) || 0);
}

// 更新角色填到一半時，先確認要不要放棄
const eqCanLeave = () => !eqIsDrafting() || confirm('「更新角色」還沒填完，要放棄這次填的數字嗎？');

function renderEquipCharBar() {
    eqEl('char-sel').innerHTML = eqChars.map((c, i) => `<option value="${i}">${escapeHtml(c.name)}</option>`).join('');
    eqEl('char-sel').value = eqCur;
    eqEl('char-bar').style.display = eqNaming ? 'none' : '';
    eqEl('name-bar').style.display = eqNaming ? '' : 'none';
}

function eqOpenNaming(type) {
    if (type === 'add' && eqChars.length >= EQ_CHAR_LIMIT) { alert(`最多只能有 ${EQ_CHAR_LIMIT} 個角色！`); return; }
    if (type === 'add' && !eqCanLeave()) return;
    eqNaming = type;
    eqEl('name').value = type === 'rename' ? eqChars[eqCur].name : '';
    renderEquipCharBar();
    eqEl('name').focus();
}

function eqSaveName() {
    const name = eqEl('name').value.trim();
    if (!name) { alert('請輸入角色名稱！'); return; }
    if (eqChars.some((c, i) => c.name === name && !(eqNaming === 'rename' && i === eqCur))) { alert('已經有同名的角色！'); return; }
    if (eqNaming === 'add') {
        eqChars.push({ name, v: {} });
        eqShowChar(eqChars.length - 1);
    } else {
        eqChars[eqCur].name = name;
        eqNaming = '';
        eqSyncChar();
        renderEquipCharBar();
    }
    triggerAutoSave();
}

function eqDeleteChar() {
    if (!confirm(`確定要刪除「${eqChars[eqCur].name}」${cards.length ? `和裡面的 ${cards.length} 張卡片` : ''}嗎？刪除後無法復原。`)) return;
    eqChars.splice(eqCur, 1);
    if (!eqChars.length) eqChars.push({ name: '角色 1', v: {} }); // 至少留一個空白角色
    eqShowChar(eqCur);
    triggerAutoSave();
}

// ===== 更新角色 =====
// prefix 為 '' 讀已採用的數值，'n-' 讀正在填的
function eqReadChar(prefix) {
    const c = {};
    EQ_CHAR.forEach(k => { c[k] = eqNum(prefix + k); });
    if (prefix && !eqEl('n-twoSub').checked) c.S2 = 0;
    return c;
}
const eqHasChar = () => ['W','B','P','M','Moff','P1'].every(k => eqNum(k) > 0);
const eqIsDrafting = () => eqEditing && EQ_STEPS.flat().some(k => eqHas('n-' + k));

// 打開表單：要重抄的格子清空並用灰字顯示上次的數字，很少變的設定帶入上次的值
function eqOpenForm() {
    eqEditing = true;
    EQ_STEPS.flat().forEach(k => {
        eqEl('n-' + k).value = '';
        eqEl('n-' + k).placeholder = eqHas(k) ? `上次 ${eqEl(k).value}` : '';
    });
    ['W','SB','X','Y'].forEach(k => { eqEl('n-' + k).value = eqEl(k).value; });
    if (!eqHas('n-X')) eqEl('n-X').value = 15; // 楓葉祝福 % 沒填過時預設 15
    eqEl('n-twoSub').checked = eqNum('S2') > 0;
    eqEl('form-msg').textContent = '';
}

// 前一步填完才開放下一步
function eqUpdateSteps() {
    const two = eqEl('n-twoSub').checked;
    eqEl('n-S2-wrap').style.display = two ? '' : 'none';
    let open = true;
    EQ_STEPS.forEach(keys => {
        keys.forEach(k => { eqEl('n-' + k).disabled = !open; });
        open = open && keys.every(k => k === 'Pmin' || (k === 'S2' && !two) || eqHas('n-' + k));
    });
    return open;
}

// 完成：全部填完、而且算得出 % 才換成新數值
function eqCommitForm() {
    const msg = eqEl('form-msg');
    if (!eqUpdateSteps() || ['W','SB','X','Y'].some(k => !eqHas('n-' + k))) { msg.textContent = '還有欄位沒填，全部填完才能完成。'; return; }
    if (eqNum('n-Pmin') > eqNum('n-P')) { msg.textContent = '最小表攻比最大表攻還大，請檢查是不是填反了。'; return; }
    const c = eqReadChar('n-'), { mains, subs, out } = eqSolve(c, []);
    if (!out.length) {
        msg.textContent = !mains.length ? '主屬性對不上，請檢查基礎主屬性（升級配點後要改）、楓葉祝福 %，以及開關楓葉祝福的主屬性。'
            : !subs.length ? '副屬性對不上，請檢查基礎副屬性、楓葉祝福 %，以及開關楓葉祝福的副屬性。'
            : '表攻對不上，請檢查武器種類、技能加多少攻擊，以及兩次的最大表攻。';
        return;
    }
    EQ_CHAR.forEach(k => { eqEl(k).value = k === 'Pmin' && !c[k] ? '' : c[k]; }); // 最小表攻只有 DPM 估算會用，可以不填
    ['cals', ...EQ_CAL].forEach(k => { eqEl(k).value = ''; }); // 舊的校正數字對應舊面板，不能沿用
    eqEditing = false;
    eqCalAuto = true;
    dpmDiff = dpmWas; // 和按「更新角色」之前比
    renderEquip();
    triggerAutoSave();
    const diff = dpmDiffNow();
    if (diff) showToast(`每分鐘傷害 ${dpmText(diff.a)} → ${dpmText(diff.b)}（${diff.t}）`);
}

// ===== 畫面 =====
const eqBare = n => n.replace(' %', ''); // 能力名稱去掉 %，用在數字後面已經有 % 的地方
const eqPct = v => (v * 100).toFixed(2) + '%';
function eqRange(list, fmt) {
    const a = fmt(Math.min(...list)), b = fmt(Math.max(...list));
    return a === b ? a : `${a}～${b}`;
}

// 已加入的校正紀錄
function eqSavedCals() {
    try { const list = JSON.parse(eqEl('cals').value || '[]'); return Array.isArray(list) ? list : []; }
    catch (e) { return []; }
}
// 正在填的這件校正；脫掉後的面板都沒填就回傳 null
function eqDraftCal() {
    if (!EQ_CAL_AFTER.some(eqHas)) return null;
    return Object.fromEntries(EQ_CAL.filter(eqHas).map(id => [id, eqNum(id)]));
}

// 角色數值與三種 %，回傳目前可能的組合 out，以及正在填的那件校正狀態 cal（none 還沒填、ok 符合、bad 對不上）
function renderEquipChar() {
    const has = eqHasChar();
    if (!has && !eqEditing) eqOpenForm();
    eqEl('view').style.display = eqEditing ? 'none' : '';
    eqEl('form').style.display = eqEditing ? '' : 'none';
    eqEl('char').classList.toggle('editing', eqEditing);
    eqEl('btn-cancel').style.display = has ? '' : 'none';
    if (eqEditing) eqUpdateSteps();
    if (!has) return { out: [], cal: 'none' };

    const c = eqReadChar('');
    // 先試「已加入的紀錄 + 正在填的這件」，對不上就不用正在填的這件
    const saved = eqSavedCals(), draft = eqDraftCal();
    let out = eqSolve(c, draft ? [...saved, draft] : saved).out;
    const cal = !draft ? 'none' : out.length ? 'ok' : 'bad';
    if (cal === 'bad') out = eqSolve(c, saved).out;

    eqEl('now').innerHTML = [['基礎主屬性', c.B], c.Pmin ? ['表攻', `${c.Pmin}～${c.P}`] : ['最大表攻', c.P], ['主屬性', c.M], ['副屬性', c.S]]
        .map(([n, v]) => `<div>${n}<b>${v}</b></div>`).join('');
    // 攻擊力（A）是反推出來的，還沒乘上攻擊力 %
    eqEl('pct').innerHTML = [['主屬性 %','p','%'],['副屬性 %','ps','%'],['攻擊力 %','a','%'],['攻擊力','A','']].map(([n, k, unit]) => {
        const u = [...new Set(out.map(o => o[k]))].sort((x, y) => x - y);
        n = eqBare(n); // % 寫在數字後面
        const [text, cls, tag] = !u.length ? ['—','bad','對不上，請更新角色'] : u.length === 1 ? [u[0] + unit,'ok','已確定'] : [`${u[0]}～${u.at(-1)}${unit}`,'maybe',`${u.length} 種可能`];
        if (k === 'ps' && eqSubWide(out)) return `<div>${n}<b>${text}</b><span class="eq-tag mute">範圍大，影響小</span></div>`;
        return `<div>${n}<b>${text}</b><span class="eq-tag ${cls}">${tag}</span></div>`;
    }).join('');
    return { out, cal };
}

// 副屬 % 的範圍是否超過 10%（對能力價值影響很小，所以校正只列為選填）
const eqSubWide = out => out.length > 0 && Math.max(...out.map(o => o.ps)) - Math.min(...out.map(o => o.ps)) > 10;

// 校正區塊：主屬／攻擊力 % 不確定時建議校正並展開；只有副屬 % 範圍大時列為選填；都夠準就隱藏
function renderEquipCal(out, cal, unsure) {
    const box = eqEl('cal'), saved = eqSavedCals(), wide = eqSubWide(out), names = unsure.join('、');
    const filled = saved.length > 0 || EQ_CAL.some(eqHas), count = saved.length + (cal === 'ok' ? 1 : 0);
    const show = eqHasChar() && !eqEditing && (filled || unsure.length > 0 || wide);
    box.style.display = show ? '' : 'none';
    eqEl('btn-cal-clear').style.display = filled ? '' : 'none';
    eqEl('btn-cal-add').style.display = cal === 'ok' && count < EQ_CAL_LIMIT ? '' : 'none';
    eqEl('cal-who').textContent = cal === 'bad' ? '（這件對不上，目前沒有使用）'
        : count ? `（已校正 ${count} 件${unsure.length ? `，但 ${names} 還沒確定` : ''}）`
        : unsure.length ? `（建議校正，${names} 還沒確定）`
        : wide ? '（選填，副屬性 % 會更準）' : '';
    eqEl('cal-msg').textContent = cal === 'bad' ? '這件的數字對不上，請檢查裝備能力、脫掉後的面板，以及上一件有沒有穿回去。目前先不使用這件。' : '';
    // 依還不準的 % 提示該挑哪種裝備
    eqEl('cal-tip').textContent = [
        unsure.includes('主屬性 %') ? '主屬性 % 還沒確定：挑主屬性很多，或主屬性 % 很多的裝備。' : '',
        unsure.includes('攻擊力 %') ? '攻擊力 % 還沒確定：挑攻擊力很多，或攻擊力 % 很多的裝備。' : '',
        wide ? '副屬性 % 範圍大：挑副屬性很多（40 以上最好）、副屬性 % 和全屬性 % 很少的裝備。' : '',
    ].filter(Boolean).join('');
    eqEl('cal-list').innerHTML = saved.map((k, i) => {
        const text = Object.entries(EQ_CAL_NAMES).filter(([id]) => parseFloat(k[id])).map(([id, n]) => `${n.replace(' %', '')} ${parseFloat(k[id])}${n.includes('%') ? '%' : ''}`).join('、');
        return `<div class="eq-cal-item"><span>第 ${i + 1} 件：${text || '沒填能力'}</span><button data-cal="${i}">刪除</button></div>`;
    }).join('');
    eqEl('cal-no').textContent = saved.length ? `第 ${saved.length + 1} 件：` : '';
    if (show && eqCalAuto) { box.open = unsure.length > 0; eqCalAuto = false; }
}

// 主屬 %、攻擊力 % 有哪些還不能確定
const eqUnsure = out => [['主屬性 %','p'],['攻擊力 %','a']].filter(([, k]) => new Set(out.map(o => o[k])).size > 1).map(x => x[0]);

function renderEquip() {
    eqSyncChar();
    renderEquipCharBar();
    renderEquipPh();
    let { out, cal } = renderEquipChar();
    const unsure = eqUnsure(out);
    renderEquipCal(out, cal, unsure);

    // 打王／打小怪、防禦
    const boss = eqEl('mode').value === 'boss', def = eqNum('def');
    document.querySelectorAll('#eq-seg button, #eq-dpm-goal button').forEach(b => b.setAttribute('aria-pressed', (b.dataset.v === 'boss') === boss));
    eqEl('boss-wrap').style.display = boss ? '' : 'none';
    const defText = eqEl('def').value;
    eqEl('boss').value = [...eqEl('boss').options].some(o => o.value === defText) ? defText : '';
    document.querySelectorAll('[data-goal]').forEach(el => { // DPM 估算裡的那一份
        const v = eqEl(el.dataset.goal).value;
        if (el.value !== v) el.value = v;
        el.disabled = !boss; // 變灰但不隱藏，切換時畫面才不會跳
    });
    const hit = eqIedRange().map(v => [v, 100 - def * eqIedLeft(v)]), ok = hit.filter(x => x[1] > 0);
    const blocked = boss && def > 0 && !ok.length;
    eqEl('mult').textContent = !(def > 0) ? '沒填防禦，不計算無視防禦的影響。'
        : blocked ? '無視防禦不足，打不出正常傷害。'
        : `防禦擋掉後，你實際打出 ${eqRange(hit.map(x => Math.max(0, x[1])), x => x.toFixed(1))}% 的傷害。` + (ok.length < hit.length ? '無視剛好在邊緣，可能打不出傷害。' : '');
    if (boss && def > 0 && !blocked) out = out.flatMap(o => ok.map(x => ({ ...o, ied: x[0] }))); // 無視的誤差一起算進範圍

    renderDpm(boss, boss ? def : 0, out);
    renderDpmDiff();

    // 這個模式用得到的能力
    const shown = EQ_ROWS.filter(([k]) => (boss ? k !== 'ied' || def > 0 : k !== 'bd' && k !== 'ied'));
    EQ_ROWS.forEach(r => { eqEl('r-' + r[0]).style.display = shown.includes(r) ? '' : 'none'; });
    renderEquipConvert(out, shown, blocked);

    if (!out.length || blocked) {
        EQ_ROWS.forEach(([k]) => { const c = eqEl('r-' + k).cells; c[2].textContent = c[3].textContent = '—'; });
        ['tA','tB','pN','pA','pB','mN','mA','mB','win'].forEach(id => { eqEl(id).textContent = '—'; eqEl(id).className = ''; });
        eqEl('note').textContent = blocked ? '' : eqHasChar() ? '角色數值對不上，請按「更新角色」重抄一次。' : '先填好「我的角色」，這裡就會顯示結果。';
        return;
    }
    eqEl('note').textContent = unsure.length ? `${unsure.join('、')} 還有多種可能，部分結果以範圍顯示。做一次校正可以縮小範圍。` : '';

    // 能力價值
    const vals = shown.map(([k, , d]) => {
        const q = eqNum('amt-' + k);
        const dq = k === 'ied' ? { IR: 1 - q / 100 } : Object.fromEntries(Object.entries(d).map(([x, y]) => [x, y * q]));
        const r = out.map(o => eqTotal(o, dq));
        return { k, atk: r.map(x => x[0] - 1), total: r.map(x => x[1] - 1) };
    });
    const signed = v => (v >= 0 ? '+' : '') + eqPct(v);
    const top = Math.max(...vals.map(v => Math.max(...v.total)));
    vals.forEach(({ k, atk, total }) => {
        const cells = eqEl('r-' + k).cells, max = Math.max(...total);
        cells[2].innerHTML = atk.every(v => Math.abs(v) < 1e-9) ? '<span class="none">不變</span>' : eqRange(atk, signed);
        cells[3].innerHTML = `${eqRange(total, signed)}${k === 'ied' && ok.length < hit.length ? ' 以上' : ''}<i style="width:${top > 0 ? Math.max(0, max / top * 100) : 0}%" class="${max > 0 && max === top ? 'best' : ''}"></i>`;
    });

    renderEquipCompare(out, signed);
}

// 能力換算（無視防禦不是線性，不列入）
function renderEquipConvert(out, shown, blocked) {
    const list = shown.filter(r => r[0] !== 'ied'), sel = eqEl('ck');
    const key = list.map(r => r[0]).join();
    if (sel.dataset.key !== key) { // 只有切換打王／打小怪時才重建選單
        const cur = list.some(r => r[0] === sel.value) ? sel.value : 'mainp';
        sel.innerHTML = list.map(([k, n]) => `<option value="${k}">${n}</option>`).join('');
        sel.value = cur;
        sel.dataset.key = key;
    }
    if (!out.length || blocked) { eqEl('eqs').innerHTML = ''; return; }
    const from = list.find(r => r[0] === sel.value)[2], n = eqNum('cn');
    eqEl('eqs').innerHTML = list.filter(r => r[0] !== sel.value).map(([, name, d]) => {
        const v = out.map(o => n * (eqTotal(o, from)[1] - 1) / (eqTotal(o, d)[1] - 1));
        return `<div>${eqBare(name)}<b>${v.every(Number.isFinite) ? eqRange(v, x => x.toFixed(2)) + (name.endsWith('%') ? '%' : '') : '—'}</b></div>`; // 例如爆擊率已滿 100%，再加也沒用
    }).join('');
}

// 裝備比較：先脫掉目前穿的，再穿上 A 或 B
function renderEquipCompare(out, signed) {
    const res = {};
    eqEl('pN').textContent = eqNum('P');
    eqEl('mN').textContent = eqNum('M');
    ['A','B'].forEach(c => {
        const d = eqDiff(c);
        res[c] = out.map(o => eqTotal(o, d));
        const t = res[c].map(x => x[1] - 1);
        eqEl('t' + c).textContent = eqRange(t, signed);
        eqEl('t' + c).className = Math.min(...t) >= 5e-5 ? 'up' : Math.max(...t) <= -5e-5 ? 'down' : '';
        // 換上後遊戲面板應該顯示的數字
        eqEl('p' + c).textContent = eqRange(res[c].map(x => eqNum('P') * x[0]), Math.round);
        eqEl('m' + c).textContent = eqRange(out.map(o => (o.M / (100 + o.p) * 100 + d.M) * (100 + o.p + d.Mp) / 100), eqFloor);
    });
    const rel = res.A.map((x, i) => x[1] / res.B[i][1] - 1), lo = Math.min(...rel), hi = Math.max(...rel);
    eqEl('win').textContent = !['A','B'].some(c => EQ_CMP.some(r => eqHas(`${c}-${r[0]}`))) ? '填入裝備 A、B 的能力，就會顯示哪件較好'
        : lo > 1e-6 ? `🏆 裝備 A 較好，比 B 多 ${eqRange(rel, eqPct)}`
        : hi < -1e-6 ? `🏆 裝備 B 較好，比 A 多 ${eqRange(rel.map(x => 1 / (1 + x) - 1), eqPct)}`
        : hi - lo < 2e-6 ? 'A、B 的傷害一樣' : eqEl('cal').style.display !== 'none' && !eqHas('cals') && !EQ_CAL.some(eqHas) ? '範圍內無法確定哪件較好，請先做一次校正' : '兩件太接近，無法確定哪件較好';
}

// ===== DPM 估算 =====
// 技能的欄位（存檔用短名稱）：t 種類、n 名稱、p 傷害 %、h 打幾下、m 最多幾隻、r 每秒幾次、d 按幾秒、c 冷卻、a=0 開始放就倒數冷卻、
// l 持續幾秒（buff）、o=1 放一下的冷卻技能（d = 放一次幾秒，不用 r）、q 觸發機率 %、k=1 改成爆擊時觸發、on=1 目前的主要技能（buff 是有開）、in=1 我的角色已經算進這個 buff（取消勾選時要扣掉）、x=1 沒勾選（冷卻、觸發、召喚物），不算進 DPM。
// 堆滿時才放的觸發技能（例如審判）：g=1、z 堆滿幾張、b 會抽到哪個 buff（buff 的編號 u）、e 抽到的機率 %、w=1 抽到就留著，等 buff 結束再放。
// 從常用清單加的 buff：pid 清單的 id、pv 當時清單的名稱和數字（現在的數字和 pv 一樣 = 使用者沒改過，管理員改清單時跟著更新）。沒填的欄位不存；buff 和單一技能加的能力，代號和 EQ_CMP 相同
const DPM_LIMIT = 20;
const DPM_SUMMON_SEC = 3; // 召喚物固定 3 秒打一次（2026-12 用影片量過兩種，都是 3 秒）
const DPM_F = { p: ['傷害 %', ''], h: ['打幾下', '1'], m: ['最多幾隻', '1'], r: ['每秒幾次', ''], d: ['按幾秒', ''], c: ['冷卻幾秒', '0'], q: ['觸發機率 %', '100'], l: ['持續幾秒', ''], z: ['堆滿幾張', ''], e: ['機率 %', ''] };
const DPM_BUFF = ['A','Ap','M','Mp','D','BD','cr','cmin','cmax','ied','mw'];
DPM_F.mw = ['楓葉祝福 %', ''];   // 只乘升級配點的基礎屬性，和裝備的全屬性 % 不同
DPM_BUFF.filter(k => !DPM_F[k]).forEach(k => { DPM_F[k] = [EQ_CMP.find(x => x[0] === k)[1], '']; });
const DPM_MORE = ['cr','D','BD','cmin','cmax','ied']; // 單一技能可以自己多的能力，只算在那一招
const DPM_TYPES = {
    main:   ['主要技能', ['p','h','m','r'], '選一個當主要技能，其他的只比較，不算進 DPM。'],
    cd:     ['冷卻技能', ['p','h','m','r','d','c'], '「施放秒數」是從放這招到接回主要技能的時間，測的時候要用平常打的主要技能來接，兩招都要會扣 MP。勾選的才會算。'],
    proc:   ['觸發技能', ['p','h','q','c'], '例如終極攻擊，放一次技能最多觸發一次。勾選的才會算。「堆滿時」是「爆擊時」的觸發技能出現幾次後放一次，例如幻影俠盜的審判。'],
    summon: ['召喚物', ['p','h'], '勾選的才會算。'],
    buff:   ['額外 buff', DPM_BUFF, '勾選的才會算。常見的可以從「＋ 常用」加，數字都能改。持續和冷卻照技能說明填秒數，會照有效的時間比例算；一直都有的留空。更新角色時就開著的 buff，角色面板選「已計入」，取消勾選就會扣掉。'],
};
// 常用 buff：從選單加進來，之後都可以自己改。管理員可以在「管理員設定」修改（存全隊共用雲端），還沒改過時用這一份
const DPM_PRESETS = [
    { id: 'maple',   n: '楓葉祝福', mw: 15, in: 1 }, // 「更新角色」規定要開著，所以一定是已計入
    { id: 'bless',   n: '進階祝福', A: 30 },
    { id: 'weather', n: '天氣', A: 30 },
    { id: 'rage',    n: '激勵', A: 20 },
    { id: 'rage2',   n: '激勵（假）', A: 12 },
    { id: 'elixir',  n: '強化秘藥', M: 40 }, // 喝全屬性 20 的，使用者自己把 40 改成 20
    { id: 'eyes',    n: '會心之眼', cr: 20, cmax: 30 },
    { id: 'eyes2',   n: '會心之眼（假）', cr: 12, cmax: 18 },
];
let dpm = { list: [] }; // 目前角色的技能與設定

// 換角色時讀出技能；內容壞掉就當成沒填
function dpmLoad() {
    let o = null;
    try { o = JSON.parse(eqEl('dpm').value || '{}'); } catch (e) { console.error('DPM 技能還原失敗', e); }
    dpm = { ...(o && typeof o === 'object' ? o : {}) };
    dpm.list = (Array.isArray(dpm.list) ? dpm.list : []).filter(s => s && Object.hasOwn(DPM_TYPES, s.t));
    dpmSyncPresets();
    dpmChanged();
}

// 技能有增減時：重畫清單、存回隱藏欄位
// 會讓這個 buff 出現的堆疊技能（例如審判 → 幸運卡牌）；沒有就是 undefined
const dpmDrawer = s => dpm.list.find(x => x.t === 'proc' && x.g && x.b && x.b === s.u);
function dpmChanged() {
    // buff 給編號，刪掉別的技能時才不會對錯；抽的 buff 被刪掉就清空
    const bs = dpm.list.filter(s => s.t === 'buff');
    if (dpm.list.some(s => s.g)) bs.forEach(s => { s.u = s.u || 1 + Math.max(0, ...bs.map(x => x.u || 0)); });
    dpm.list.forEach(s => { if (s.b && !bs.some(x => x.u === s.b)) delete s.b; });
    const mains = dpm.list.filter(s => s.t === 'main');
    if (mains.length && !mains.some(s => s.on)) mains[0].on = 1; // 一定有一個主要技能
    // 第二排的欄位：% 放在數字後面
    const inline = (k, num) => `<label>${DPM_F[k][0].replace(' %', '')}${num(k)}${DPM_F[k][0].endsWith('%') ? ' %' : ''}</label>`;
    // 有加的能力列成欄位，其他的從選單加
    const adds = (s, i, keys, num, text) => keys.filter(k => k in s).map(k => inline(k, num)).join('')
        + `<select class="cloud-input" data-dpm="add" data-i="${i}" aria-label="${text}"><option value="">＋ ${text}</option>${keys.filter(k => !(k in s)).map(k => `<option value="${k}">${DPM_F[k][0]}</option>`).join('')}</select>`;
    // 常用 buff 選單：已經加過的不列
    const left = getBuffPresets().filter(x => !bs.some(s => s.pid === x.id || s.n === x.n));
    const presets = left.length ? `<select class="cloud-input" data-preset aria-label="常用 buff"><option value="">＋ 常用</option>${left.map(x => `<option value="${escapeHtml(x.id)}">${escapeHtml(x.n)}</option>`).join('')}${left.length > 1 ? '<option value="all">全部加入</option>' : ''}</select>` : '';
    eqEl('dpm-list').innerHTML = Object.entries(DPM_TYPES).map(([t, [title, keys, hint]]) => {
        const rows = dpm.list.map((s, i) => [s, i]).filter(([s]) => s.t === t).map(([s, i]) => {
            const box = (k, on, text) => `<label class="dpm-chk"><input type="checkbox" data-dpm="${k}" data-i="${i}"${on ? ' checked' : ''}> ${text}</label>`;
            const num = k => `<input type="number" inputmode="decimal" min="0" class="cloud-input" data-dpm="${k}" data-i="${i}" value="${escapeHtml(String(s[k] ?? ''))}" placeholder="${t !== 'buff' ? DPM_F[k][1] : k === 'l' ? '常駐' : ''}"${t === 'buff' && k === 'c' && dpmDrawer(s) ? ' data-auto="1"' : ''}>`;
            const name = `<input type="text" maxlength="12" class="cloud-input" data-dpm="n" data-i="${i}" value="${escapeHtml(String(s.n ?? ''))}">`;
            // 放一下的冷卻技能不用填每秒幾次，要測的是放一次幾秒
            // 已計入的 buff 當成常駐，不用填時間
            const show = t === 'buff' ? (s.in && !dpmDrawer(s) ? [] : ['l', 'c']) : t === 'proc' ? (s.g ? ['p', 'h', 'z'] : s.k ? ['p', 'h', 'c'] : keys) : t !== 'cd' ? keys : keys.filter(k => k !== (s.o ? 'r' : '')), test = s.o ? 'd' : 'r';
            const pick = (k, label, opts, cur) => `<label>${label}<select class="cloud-input" data-dpm="${k}" data-i="${i}">${opts.map(([v, x]) => `<option value="${v}"${String(v) === String(cur) ? ' selected' : ''}>${escapeHtml(String(x))}</option>`).join('')}</select></label>`;
            const field = k => { const label = `<label>${k === 'd' && s.o ? '施放秒數' : DPM_F[k][0]}${num(k)}</label>`; return k === test && window.skillSpeed ? `<div class="dpm-spd">${label}<button type="button" data-speed="${i}">測速</button></div>` : label; };
            return `<div class="dpm-row" data-row="${i}"><button type="button" class="dpm-grip" data-grip="${i}" aria-label="拖曳換位置，或按上下鍵" title="拖曳換位置">☰</button>${t === 'main' ? `<input type="radio" name="dpm-main" data-dpm="on" data-i="${i}"${s.on ? ' checked' : ''} aria-label="當主要技能">` : t === 'buff' ? `<input type="checkbox" data-dpm="on" data-i="${i}"${s.on ? ' checked' : ''} aria-label="使用這個 buff">` : `<input type="checkbox" data-dpm="x" data-i="${i}"${s.x ? '' : ' checked'} aria-label="使用這個技能">`}
                <div class="dpm-f"><label>名稱${name}</label>${t === 'buff' ? `<label>角色面板<select class="cloud-input" data-dpm="in" data-i="${i}"><option value="">未計入</option><option value="1"${s.in ? ' selected' : ''}>已計入</option></select></label>` : ''}${t === 'cd' ? `<label>放法<select class="cloud-input" data-dpm="o" data-i="${i}"><option value="">按住</option><option value="1"${s.o ? ' selected' : ''}>放一下</option></select></label>` : ''}${show.map(k => (t === 'proc' && k === 'h' ? field(k) + pick('g', '觸發方式', [['', '機率'], ['k', '爆擊時'], ['g', '堆滿時']], s.g ? 'g' : s.k ? 'k' : '') : field(k))).join('')}`
                // 第二排：打勾的選項和這一招自己多的能力
                + `<div class="dpm-buff dpm-more">${t === 'cd' && !s.o ? box('a', s.a !== 0, '放完才冷卻') : s.g ? pick('b', '會抽到', [['', '不選'], ...bs.map(x => [x.u, x.n || '沒有名稱'])], s.b || '') + (s.b ? inline('e', num) + box('w', s.w, '抽到就留著') : '') : ''}${t === 'buff' ? adds(s, i, DPM_BUFF, num, '加能力') : adds(s, i, DPM_MORE, num, '這招自己多的能力')}</div>`
                + `</div><div class="dpm-r" data-r="${i}"></div><button class="dpm-del" data-del="${i}" aria-label="刪除技能">✕</button></div>`;
        }).join('');
        return `<div class="dpm-group"><h5>${title}</h5><button class="calc-btn btn-gray" data-add="${t}">＋ 新增</button>${t === 'buff' ? presets : ''}</div>${rows && hint ? `<p class="eq-hint" style="margin-bottom:8px;">${hint}</p>` : ''}${rows}`;
    }).join('');
    dpmStore();
}
function dpmStore() {
    eqEl('dpm').value = dpm.list.length ? JSON.stringify(dpm) : '';
}

// 拖曳 ☰ 換位置（滑鼠和觸控都可以），只能在同一種技能裡換
function dpmDragStart(e) {
    const grip = e.target.closest('[data-grip]');
    if (!grip || e.button) return;
    e.preventDefault();
    const row = grip.closest('.dpm-row');
    row.classList.add('dragging');
    const move = ev => {
        // 移動旁邊的列，不動正在拖的那一列，手機才不會中斷
        const prev = row.previousElementSibling, next = row.nextElementSibling, mid = el => { const b = el.getBoundingClientRect(); return b.top + b.height / 2; };
        const y = ev.clientY;
        if (prev?.classList.contains('dpm-row') && y < mid(prev)) row.after(prev);
        else if (next?.classList.contains('dpm-row') && y > mid(next)) row.before(next);
    };
    const end = () => {
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', end);
        document.removeEventListener('pointercancel', end);
        row.classList.remove('dragging');
        dpmReorder();
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', end);
    document.addEventListener('pointercancel', end);
}
// 照畫面上的順序重排
function dpmReorder() {
    const order = [...document.querySelectorAll('#eq-dpm-list [data-row]')].map(el => Number(el.dataset.row));
    if (order.length !== dpm.list.length || order.every((v, i) => !i || v > order[i - 1])) return; // 沒換位置
    dpm.list = order.map(i => dpm.list[i]);
    dpmChanged();
    renderEquip();
    triggerAutoSave();
}

// 管理員改了常用清單：使用者沒改過數字的跟著更新，改過的不動。有沒有勾和「角色面板」是個人的，不比也不改
const dpmPresetVals = x => Object.fromEntries(['n', ...DPM_BUFF, 'l', 'c'].filter(k => String(x[k] ?? '') !== '').map(k => [k, x[k]]));
const dpmSameVals = (a, b) => [...DPM_BUFF, 'l', 'c'].every(k => (parseFloat(a[k]) || 0) === (parseFloat(b[k]) || 0));
function dpmSyncPresets() {
    if (!buffPresetsReady) return; // 雲端還沒讀到，不能拿預設清單來比
    const done = [];
    dpm.list.filter(s => s.t === 'buff').forEach(s => {
        const x = s.pid ? getBuffPresets().find(p => p.id === s.pid) : getBuffPresets().find(p => p.n === s.n);
        if (!x) return; // 自己加的，或管理員已經刪掉的
        // 以前加的沒有記錄：和程式裡的預設一樣，也當成沒改過
        const was = s.pv || DPM_PRESETS.find(p => p.id === x.id && dpmSameVals(s, p));
        if (!dpmSameVals(s, x)) {
            if (!was || !dpmSameVals(s, was)) return; // 使用者改過
            [...DPM_BUFF, 'l', 'c'].forEach(k => { if (x[k]) s[k] = x[k]; else delete s[k]; });
            done.push(`${x.n}（${buffPresetText({ ...x, in: 0 })}）`);
        }
        if (was && s.n === was.n) s.n = x.n; // 管理員改名
        s.pid = x.id;
        s.pv = dpmPresetVals(x);
    });
    if (!done.length) return;
    showToast(`常用 buff 已更新：${done.join('、')}`);
    setTimeout(triggerAutoSave, 0);
}
// 雲端的清單有變時，更新目前的角色和選單（其他角色在切換過去時更新）
function dpmPresetsChanged() {
    dpmSyncPresets();
    dpmChanged();
    renderEquip();
    renderModalBuffList();
}

// 加入常用 buff：v 是清單的 id，或 'all' 全部
function dpmAddPreset(v) {
    const has = x => dpm.list.some(s => s.t === 'buff' && (s.pid === x.id || s.n === x.n));
    const list = getBuffPresets().filter(x => (v === 'all' || x.id === v) && !has(x));
    if (dpm.list.length + list.length > DPM_LIMIT) { alert(`最多只能有 ${DPM_LIMIT} 個技能，放不下！`); dpmChanged(); return; }
    list.forEach(({ id, ...x }) => {
        const s = { t: 'buff', on: 1, ...x, pid: id, pv: dpmPresetVals(x) };
        if (x.mw && eqNum('X')) s.mw = eqNum('X'); // 用「更新角色」填的楓葉祝福 %
        dpm.list.push(s);
    });
    dpmChanged();
}

// 使用者改了某一格
function dpmInput(el) {
    const k = el.dataset.dpm, s = dpm.list[el.dataset.i];
    if (k === 'add') { // 幫 buff 或這一招加一種能力
        if (!el.value) return;
        const at = `#eq-dpm-list [data-dpm="${el.value}"][data-i="${el.dataset.i}"]`;
        s[el.value] = '';
        dpmChanged();
        document.querySelector(at).focus();
        return;
    }
    if (k === 'g') { // 觸發方式
        delete s.k; delete s.g;
        if (el.value) s[el.value] = 1;
        const bs = dpm.list.filter(x => x.t === 'buff');
        dpmChanged();
        if (s.g && !s.b && bs.length === 1 && !bs[0].in) s.b = bs[0].u; // 只有一個 buff 時直接選好
    } else if (k === 'b') { if (el.value) s.b = Number(el.value); else delete s.b; }
    else if (k === 'on' && s.t === 'main') dpm.list.filter(x => x.t === 'main').forEach(x => { if (x === s) x.on = 1; else delete x.on; });
    else if (k === 'x') { if (el.checked) delete s.x; else s.x = 1; } // 沒勾 = 不算
    else if (k === 'a') { if (el.checked) delete s.a; else s.a = 0; }
    else if (el.type === 'checkbox') { if (el.checked) s[k] = 1; else delete s[k]; }
    else if (el.value.trim()) s[k] = el.value; else delete s[k];
    if (k === 'n' && s.u) document.querySelectorAll(`#eq-dpm-list [data-dpm="b"] option[value="${s.u}"]`).forEach(o => { o.textContent = s.n || '沒有名稱'; }); // buff 改名
    if (['o', 'in', 'g', 'b'].includes(k)) { dpmChanged(); document.querySelector(`#eq-dpm-list [data-dpm="${k}"][data-i="${el.dataset.i}"]`).focus(); return; } // 要填的欄位不同
    dpmStore();
}

const dpmText = v => (v >= 1e8 ? (v / 1e8).toFixed(2) + ' 億' : v >= 1e4 ? (v / 1e4).toFixed(v >= 1e6 ? 0 : 1) + ' 萬' : Math.round(v).toString());

// 傷害計算：mobs 隻怪時，每個技能放著一直打的每秒傷害（含觸發），以及全部加起來的 DPM
// effOf(share) 回傳「技能 → 打一下 100% 的傷害 unit 和爆擊率 crit」；share = 抽到的 buff 有多少時間有效。list = 要算哪些技能，不填就是有勾選的
const dpmUsed = () => dpm.list.filter(s => !s.x);
function dpmCalc(mobs, effOf, list = dpmUsed()) {
    const n = (s, k, base = 0) => { const v = parseFloat(s[k]); return Number.isFinite(v) && v >= 0 ? v : base; };
    const hits = s => n(s, 'h', 1), dmg = (s, eff) => n(s, 'p') / 100 * hits(s) * eff(s).unit; // 放一次對一隻怪的傷害
    // 放一下的冷卻技能（或沒填每秒幾次）= 在那幾秒裡只放一下
    const rate = s => (s.o ? 0 : n(s, 'r')) || (s.t === 'cd' && n(s, 'd') > 0 ? 1 / n(s, 'd') : 0);
    const procs = list.filter(s => s.t === 'proc' && !s.g), stacks = list.filter(s => s.g);
    // 觸發技能每秒幾次：爆擊時 = 打出的幾下裡至少一下爆擊；有冷卻時，要等冷卻完的下一次攻擊才可能再觸發
    const procRate = (x, s, eff) => {
        const r = rate(s), q = x.k ? 1 - (1 - eff(s).crit) ** hits(s) : Math.min(1, n(x, 'q', 100) / 100);
        return r > 0 && q > 0 ? r / (Math.max(1, Math.ceil(n(x, 'c') * r - 1e-9)) + 1 / q - 1) : 0;
    };
    const own = (s, eff) => dmg(s, eff) * rate(s) * Math.min(mobs, Math.max(1, n(s, 'm', 1)));

    // 堆滿時才放的技能：times = 每個技能佔多少時間。算出平均幾秒放一次（every），和抽到的 buff 有多少時間有效（up）
    const solve = times => {
        const every = new Map(), up = new Map();
        const full = (x, on) => { // 幾秒堆滿一次；on = 抽到的 buff 是不是開著
            const eff = effOf(on ? new Map([[on, 1]]) : new Map());
            let cards = 0;
            times.forEach((w, s) => procs.filter(p => p.k).forEach(p => { cards += w * procRate(p, s, eff); }));
            return cards > 0 && n(x, 'z') > 0 ? n(x, 'z') / cards : 0;
        };
        stacks.forEach(x => {
            const b = effOf.on.find(s => s.u && s.u === x.b), t0 = full(x), p = b ? Math.min(1, n(x, 'e') / 100) : 0, last = b ? n(b, 'l') : 0;
            if (!t0) return;
            if (!p || !last) { every.set(x, t0); return; }
            const t1 = full(x, b);
            // 抽到之後幾秒再放：留著 = 等 buff 結束；不留 = 堆滿就放。buff 結束後才堆滿的，後半段用沒有 buff 的速度堆
            const wait = t1 > last ? last + (1 - last / t1) * t0 : x.w ? last : t1;
            const avg = p * wait + (1 - p) * t0;
            every.set(x, avg);
            up.set(b, n(b, 'c') > 0 ? Math.min(1, last / n(b, 'c')) : p * Math.min(last, wait) / avg); // 冷卻有自己填就照填的
        });
        return { every, up, eff: effOf(up) };
    };
    const full = s => { const { every, eff } = solve(new Map([[s, 1]])); return own(s, eff) + procs.reduce((t, x) => t + dmg(x, eff) * procRate(x, s, eff), 0) + stacks.reduce((t, x) => t + (every.has(x) ? dmg(x, eff) / every.get(x) : 0), 0); };

    const cds = list.filter(s => s.t === 'cd' && n(s, 'd') > 0 && rate(s) > 0);
    // 冷卻技能佔多少時間：放完才冷卻 = 按 ÷（按 + 冷卻）
    const raw = cds.map(s => { const d = n(s, 'd'), c = n(s, 'c'); return d / (s.a === 0 && !s.o ? Math.max(d, c) : d + c); });
    const busy = raw.reduce((a, b) => a + b, 0), over = busy > 1 + 1e-9;
    const share = new Map(cds.map((s, i) => [s, over ? raw[i] / busy : raw[i]]));
    const main = list.find(s => s.t === 'main' && s.on);
    if (main) share.set(main, Math.max(0, 1 - busy));

    const { every, up, eff } = solve(share);
    const part = new Map(); // 每個技能在 DPM 裡的每秒傷害
    share.forEach((w, s) => { part.set(s, own(s, eff) * w); procs.forEach(x => part.set(x, (part.get(x) || 0) + dmg(x, eff) * procRate(x, s, eff) * w)); });
    every.forEach((t, x) => part.set(x, dmg(x, eff) / t));
    list.filter(s => s.t === 'summon').forEach(s => part.set(s, dmg(s, eff) / DPM_SUMMON_SEC));
    return { full, part, main, over, every, up, total: [...part.values()].reduce((a, b) => a + b, 0) };
}

// 桌面版的技能測速（site.js 送來）：按了某個技能的「測速」就直接填進去；沒按就測的，問要填到哪個技能
let dpmGot = null, dpmWait = null, dpmDone = false, dpmFail = ''; // 測到的數字、正在等測速的技能、這個技能填過了沒、測不到的原因
window.addEventListener('skill-speed', e => {
    // rate = 每秒幾次；sec = 放一下的冷卻技能放一次幾秒
    const cast = Number(e.detail?.sec) > 0, v = Number(cast ? e.detail.sec : e.detail?.rate);
    dpmFail = v > 0 ? '' : String(e.detail?.error || '');
    if (!(v > 0)) { renderDpmGot(); return; }
    if (!dpmWait || !!dpmWait.o !== cast) { dpmWait = null; dpmGot = { k: cast ? 'd' : 'r', v: v.toFixed(2) }; renderDpmGot(); return; }
    dpmWait[cast ? 'd' : 'r'] = v.toFixed(2);
    showToast(`⏱ 已填入${dpmWait.n || '技能'}：${cast ? `施放秒數 ${dpmWait.d}` : `每秒 ${dpmWait.r} 次`}`);
    if (cast) dpmDone = true; else dpmWait = null; // 放一次幾秒要多測幾次，再測到就直接換掉
    dpmChanged();
    renderEquip();
    triggerAutoSave();
});
window.addEventListener('skill-speed-key', () => renderDpmGot());
function renderDpmGot() {
    const box = eqEl('dpm-got');
    if (!dpm.list.includes(dpmWait)) dpmWait = null; // 換角色或刪掉了
    box.style.display = dpmGot || dpmWait ? '' : 'none';
    if (dpmWait) {
        const key = window.skillSpeed?.key;
        box.innerHTML = `<span>⏱ 要測<b>${escapeHtml(String(dpmWait.n || '這個技能'))}</b>：${dpmDone && dpmWait.o ? `已填入 <b>${escapeHtml(String(dpmWait.d ?? ''))}</b> 秒。建議總共測 3 次，數字差不多就可以，會留最短的（不是平均）。` : key ? (dpmWait.o ? `回遊戲按 <b>${escapeHtml(key)}</b>，等 1 秒放這招，馬上按住平常打的主要技能，聽到第二聲就好了，會自動填好。建議測 3 次，會留最短的。` : `回遊戲按住技能，再按 <b>${escapeHtml(key)}</b>，聽到第二聲就好了，會自動填好。測 1 次就可以，裡面已經算了好幾下的平均。`) : '先在跳出的視窗框選 MP、設定快捷鍵。'}</span>`
            + (dpmFail ? `<span class="dpm-fail">剛才沒測到：${escapeHtml(dpmFail)}</span>` : '') + '<button class="calc-btn btn-gray" data-got="no">' + (dpmDone && dpmWait.o ? '好了' : '取消') + '</button>';
        return;
    }
    if (!dpmGot) return;
    const btn = (to, text) => `<button class="calc-btn btn-gray" data-got="${to}">${text}</button>`;
    const one = dpmGot.k === 'd'; // 放一下的冷卻技能
    box.innerHTML = `<span>剛測到${one ? `放一次 <b>${dpmGot.v}</b> 秒` : `每秒 <b>${dpmGot.v}</b> 次`}，填到：</span>`
        + dpm.list.map((s, i) => ((s.t === 'main' && !one) || (s.t === 'cd' && !!s.o === one) ? btn(i, escapeHtml(String(s.n || DPM_TYPES[s.t][0]))) : '')).join('')
        + (one ? '' : btn('main', '＋ 新的主要技能')) + btn('cd', '＋ 新的冷卻技能') + btn('no', '不用');
}

// buff 有效的時間比例：持續 ÷ 冷卻（一放就開始冷卻）；沒填完就當一直都有
function dpmUptime(s) {
    const l = parseFloat(s.l), c = parseFloat(s.c);
    return s.t === 'buff' && !s.in && l > 0 && c > l ? l / c : 1;
}
// buff（和單一技能自己多的能力）加起來的差異；無視是相乘。不是一直都有的，照有效時間的比例算
// list 是有開的；up = 抽到的 buff 有多少時間有效，full = 都當成開著。「已計入」的本來就在面板裡，所以是扣掉沒有的那段時間
function dpmBuffs(list, up = new Map(), full) {
    const d = { IR: 1 };
    [...list, ...dpm.list.filter(s => s.t === 'buff' && s.in && !list.includes(s))].forEach(s => DPM_BUFF.forEach(k => {
        const has = !list.includes(s) ? 0 : full ? 1 : up.get(s) ?? (dpmDrawer(s) ? 0 : dpmUptime(s)); // 有效的時間比例
        let v = parseFloat(s[k]) || 0;
        if (k === 'ied') { const left = 1 - Math.min(100, v) / 100; d.IR *= s.in ? has + (1 - has) / Math.max(1e-9, left) : 1 - has * (1 - left); return; }
        if (k === 'cr' && !s.in && has < 1) v = Math.min(v, Math.max(0, 100 - eqNum('cr'))); // 超過 100% 的爆擊率沒有用
        const add = (key, x) => { d[key] = (d[key] || 0) + x * (s.in ? has - 1 : has); };
        if (k === 'mw') { add('M', eqNum('B') * v / 100); add('S', eqNum('SB') * v / 100); }
        else add(k, v);
    }));
    return d;
}

function renderDpm(boss, def, out0) {
    const P = eqNum('P');
    dpmNow = null;
    eqEl('dpm-nomin').style.display = eqHasChar() && !eqNum('Pmin') && !eqEditing ? '' : 'none';
    eqEl('dpm-max').textContent = P;
    renderDpmGot();
    const out = id => eqEl('dpm-' + id), clear = () => { out('up').innerHTML = ''; out('min').textContent = '—'; out('sec').textContent = ''; out('best').innerHTML = ''; document.querySelectorAll('#eq-dpm-list [data-r]').forEach(el => { el.innerHTML = ''; }); };
    if (!eqHasChar()) { clear(); out('note').textContent = '先填好「我的角色」，這裡就會顯示結果。'; return; }
    const pass = 1 - def / 100 * eqIedLeft(eqNum('ied')); // buff 的無視在下面用倍率算
    if (pass <= 0) { clear(); out('note').textContent = '無視防禦不足，打不出正常傷害。'; return; }

    // 100% 傷害打一下的平均：平均表攻 × 總傷 × 爆擊 × 防禦
    const lo = Math.min(P, eqNum('Pmin') || P), rateOf = v => Math.min(100, Math.max(0, v)) / 100;
    const base = (lo + P) / 2 * (100 + eqNum('D') + (boss ? eqNum('BD') : 0)) / 100
        * (1 + rateOf(eqNum('cr')) * (eqCritDmg('cmin', 120) + eqCritDmg('cmax', 150)) / 200) * pass;
    // buff：用裝備比較的公式算倍率；屬性 % 有多種可能時取平均
    const avg = r => (r.length ? r.reduce((a, b) => a + b, 0) / r.length : 1);
    // 回傳 dpmCalc 要的 eff：每一招再加上它自己多的能力；沒有的共用同一個結果
    const withBuffs = list => Object.assign(up => {
        const memo = new Map();
        return s => {
            const own = DPM_MORE.some(k => parseFloat(s[k])) ? s : null;
            if (!memo.has(own)) {
                const all = own ? [...list, own] : list, d = dpmBuffs(all, up);
                memo.set(own, { unit: base * avg(out0.map(o => eqRatio(o, d)[1])), crit: rateOf(eqNum('cr') + (d.cr || 0)) });
            }
            return memo.get(own);
        };
    }, { on: list });
    const buffs = dpm.list.filter(s => s.t === 'buff' && s.on), eff = withBuffs(buffs);
    const now = dpmCalc(1, eff); // DPM 只算打一隻，打很多隻看「幾隻用哪招」

    if (now.total > 0 && out0.length) dpmNow = { now, buffs, out0, gain: new Map(), goal: boss ? `打王，${def > 0 ? `防禦 ${def}%` : '不計算防禦'}${def > 0 && eqNum('curse') ? `，降魔咒 ${eqNum('curse')}%` : ''}` : '打小怪' };

    out('min').textContent = now.total > 0 ? dpmText(now.total * 60) : '—';
    out('sec').textContent = now.total > 0 ? `每秒 ${dpmText(now.total)}` : '';
    out('note').textContent = [
        boss && !(def > 0) ? '沒填防禦，不計算無視防禦的影響。' : '',
        !out0.length && (dpm.list.some(s => s.t === 'buff' && !s.on !== !s.in) || dpm.list.some(s => s.t !== 'buff' && DPM_MORE.some(k => parseFloat(s[k])))) ? '角色數值對不上，buff 和單一技能的加成沒有算進去，請按「更新角色」重抄一次。' : '',
        now.over ? '冷卻技能太多，一直放也放不完，主要技能沒有時間放。' : '',
    ].join('');

    // 和「我的角色」比：另外加的 buff 和扣掉的 buff 合起來，表攻和總傷害變多少
    const inside = dpm.list.filter(s => s.t === 'buff' && s.in);
    const real = [...buffs.filter(s => !s.in), ...inside.filter(s => !s.on)].filter(s => DPM_BUFF.some(k => parseFloat(s[k])));
    if (real.length && out0.length) {
        const atk = avg(out0.map(o => eqRatio(o, dpmBuffs(buffs, undefined, true))[0])), was = dpmCalc(1, withBuffs(inside)).total;
        const line = (name, a, b, text) => `<div><span>${name}</span>${Math.abs(b / a - 1) < 1e-9 ? '<b>不變</b>' : `${text(a)} → <b>${text(b)}</b><em${b < a ? ' class="less"' : ''}>${b > a ? '+' : ''}${((b / a - 1) * 100).toFixed(1)}%</em>`}</div>`;
        out('up').innerHTML = `<h5>和我的角色比</h5>` + line('最大表攻', P, P * atk, v => Math.round(v).toLocaleString())
            + (was > 0 ? line('每分鐘傷害', was * 60, now.total * 60, dpmText) : '')
            + (real.some(s => (now.up.get(s) ?? dpmUptime(s)) < 1) ? '<p class="eq-hint" style="margin-top:6px;">表攻是 buff 都開著的時候；傷害已照有效的時間比例算。</p>' : '');
    } else out('up').innerHTML = '';

    const mains = dpm.list.filter(s => s.t === 'main' && now.full(s) > 0), top = Math.max(0, ...mains.map(now.full));
    document.querySelectorAll('#eq-dpm-list [data-r]').forEach(el => {
        const s = dpm.list[el.dataset.r];
        if (s.t === 'buff') { // 這個 buff 讓 DPM 多多少
            const other = dpmCalc(1, withBuffs(s.on ? buffs.filter(b => b !== s) : [...buffs, s])), t = other.total;
            const by = dpmDrawer(s), w = by ? (s.on ? now : other).up.get(s) ?? 0 : dpmUptime(s);
            if (by) { // 抽到的 buff：冷卻自動算，顯示在還沒填的格子裡
                const box = document.querySelector(`#eq-dpm-list [data-dpm="c"][data-i="${el.dataset.r}"]`), last = parseFloat(s.l);
                if (box) box.placeholder = w > 0 && last > 0 ? Math.round(last / w) : '';
                if (!(w > 0)) { el.innerHTML = by.x ? `「${escapeHtml(String(by.n || '堆疊技能'))}」沒勾，不會抽到` : !(last > 0) ? '先填持續幾秒' : '堆疊技能還沒填完'; return; }
            }
            const up = (s.on ? now.total / t : t / now.total) - 1;
            if (dpmNow && s.on && Number.isFinite(up)) dpmNow.gain.set(s, up); // 存卡片用
            el.innerHTML = !DPM_BUFF.some(k => parseFloat(s[k])) ? '還沒填完' : Number.isFinite(up) && out0.length ? `${s.on ? '' : s.in ? '已扣掉，開了 ' : '沒開，開了 '}DPM <b>+${(up * 100).toFixed(1)}%</b>${w < 1 ? `<span class="tip">${(w * 100).toFixed(0)}% 的時間有效</span>` : ''}` : '';
            return;
        }
        // 沒勾選的也算出放了會怎樣，讓使用者決定要不要勾
        const others = dpmUsed().filter(x => x !== s), as = s.x ? dpmCalc(1, eff, [...others, s]) : now;
        const v = as.part.get(s) || 0, own = s.t === 'main' || s.t === 'cd' ? as.full(s) : v;
        const ratio = s.x ? '沒勾，不算' : v > 0 && now.total > 0 ? `佔 ${(v / now.total * 100).toFixed(0)}%` : s.t === 'main' && own > 0 ? '只比較' : '';
        const best = s.t === 'main' && mains.length > 1 && own === top;
        // 冷卻技能值不值得放：和不放、時間都拿來打主要技能比
        let worth = '';
        if (s.t === 'cd' && own > 0 && now.main && now.full(now.main) > 0) {
            const diff = (as.total / dpmCalc(1, eff, others).total - 1) * 100;
            worth = Math.abs(diff) < 0.05 ? '<span class="tip">放不放差不多</span>' : diff > 0 ? `<span class="tip good">值得放，DPM +${diff.toFixed(1)}%</span>` : `<span class="tip warn">不值得放，DPM ${diff.toFixed(1)}%</span>`;
        }
        el.innerHTML = own > 0 ? `每秒 <b${best ? ' class="best"' : ''}>${dpmText(own)}</b>${ratio ? `　${ratio}` : ''}${worth}${as.every.has(s) ? `<span class="tip">平均 ${as.every.get(s).toFixed(1)} 秒放一次</span>` : ''}` : s.g && !dpmUsed().some(x => x.t === 'proc' && x.k) ? '要先加「爆擊時」觸發的技能' : '還沒填完';
    });

    // 幾隻用哪招：主要技能有兩個以上才比
    const lines = [];
    if (mains.length > 1) {
        const far = Math.min(30, Math.max(...mains.map(s => parseFloat(s.m) || 1)));
        for (let k = 1; k <= far; k++) {
            const { full } = dpmCalc(k, eff), best = mains.reduce((a, b) => (full(b) > full(a) * (1 + 1e-9) ? b : a));
            if (lines.at(-1)?.s === best) lines.at(-1).to = k; else lines.push({ s: best, from: k, to: k });
        }
    }
    out('best').innerHTML = lines.length ? '<h5>幾隻用哪招</h5>' + lines.map((x, i) =>
        `<div><span>${i === lines.length - 1 ? (x.from === 1 ? '不管幾隻' : `${x.from} 隻以上`) : x.from === x.to ? `${x.from} 隻` : `${x.from}～${x.to} 隻`}</span><b>${escapeHtml(String(x.s.n || '沒有名稱'))}</b></div>`).join('')
        + '<p class="eq-hint" style="margin-top:6px;">只比主要技能（包含觸發技能），比的是全部怪加起來的每秒傷害。冷卻技能不管幾隻都照放，不列入。</p>' : '';
}

// ===== 我的卡片 =====
// 存下當時的角色能力、技能和結果，之後換裝備或改技能都不會變。存在每個角色的 cards（JSON）：
// n 名稱、d 日期、g 打什麼、v 每秒傷害、st 能力（單一數字，或反推的 [最小, 最大]）、sk 技能 [種類, 名稱, 佔多少, 打法]、bf buff [名稱, 內容]、list 技能清單（套用時用）
const CARD_LIMIT = 10;
// 更新角色前後的差別：先記下當時的傷害和條件，目標或技能不一樣時不能比，就不顯示
let dpmWas = null, dpmDiff = null;
const dpmSnap = () => dpmNow && { v: dpmNow.now.total * 60, key: JSON.stringify([dpmNow.goal, eqEl('dpm').value, eqNum('Pmin') > 0]) };
// 在 DPM 估算改目標時，上面的「能力價值」也會變高變矮；捲動補回來，畫面才不會跳
function dpmGoalRender() {
    const el = eqEl('dpm-goal'), top = el.getBoundingClientRect().top;
    renderEquip();
    window.scrollBy({ top: el.getBoundingClientRect().top - top, behavior: 'instant' });
    triggerAutoSave();
}
function dpmDiffNow() {
    const now = dpmSnap();
    if (!dpmDiff || !now || now.key !== dpmDiff.key) return null;
    const p = (now.v / dpmDiff.v - 1) * 100;
    return { a: dpmDiff.v, b: now.v, p, t: Math.abs(p) < 0.05 ? '不變' : `${p > 0 ? '+' : ''}${p.toFixed(1)}%` };
}
function renderDpmDiff() {
    const d = dpmDiffNow(), el = eqEl('dpm-diff');
    el.style.display = dpmDiff ? '' : 'none';
    el.classList.toggle('off', !d); // 條件不同時留著位置，只說明不能比
    el.innerHTML = !d ? '<span>目標、技能或最小表攻和更新前不同，先不比較。</span><button type="button" data-diff aria-label="關閉">✕</button>' : `<span>這次更新角色：${dpmText(d.a)} → <b>${dpmText(d.b)}</b></span><em${d.p <= -0.05 ? ' class="less"' : ''}>${d.t}</em><button type="button" data-diff aria-label="關閉">✕</button>`;
}
let dpmNow = null;    // 目前 DPM 的結果，存卡片用；算不出來就是 null
let cards = [];       // 目前角色的卡片
let cardOpen = -1;    // 點開的卡片
let cardCmp = -1;     // 和點開的比較的卡片
let cardRename = false;

function cardLoad() {
    let list = null;
    try { list = JSON.parse(eqEl('cards').value || '[]'); } catch (e) { console.error('卡片還原失敗', e); }
    cards = (Array.isArray(list) ? list : []).filter(x => x && x.st && Array.isArray(x.sk) && Array.isArray(x.bf) && Array.isArray(x.list));
    cardOpen = cardCmp = -1;
    cardRename = false;
    eqEl('card-name').value = '';
    renderCards();
}
function cardStore() {
    eqEl('cards').value = cards.length ? JSON.stringify(cards) : '';
    eqSyncChar();
    triggerAutoSave();
}

// 用目前的結果做一張卡片
function cardMake(name) {
    const { now, buffs, out0, goal, gain } = dpmNow, f = (s, k, base) => parseFloat(s[k]) || base;
    const span = k => { const v = out0.map(o => o[k]), a = Math.min(...v), b = Math.max(...v); return a === b ? a : [a, b]; };
    const adds = (s, keys) => keys.filter(k => parseFloat(s[k])).map(k => `${eqBare(DPM_F[k][0])} +${parseFloat(s[k])}${DPM_F[k][0].endsWith('%') ? '%' : ''}`);
    const how = s => [
        `${f(s, 'p', 0)}% × ${f(s, 'h', 1)}`,
        f(s, 'm', 1) > 1 ? `最多 ${f(s, 'm', 1)} 隻` : '',
        s.t === 'summon' ? `每 ${DPM_SUMMON_SEC} 秒` : s.o || s.t === 'proc' || !f(s, 'r', 0) ? '' : `每秒 ${f(s, 'r', 0)} 次`,
        s.t === 'cd' ? `${s.o ? '施放' : '按'} ${f(s, 'd', 0)} 秒、冷卻 ${f(s, 'c', 0)} 秒${s.a === 0 && !s.o ? '（開始放就倒數）' : ''}` : '',
        s.t !== 'proc' ? '' : s.g ? `堆滿 ${f(s, 'z', 0)} 張${s.b ? (s.w ? '，抽到就留著' : '，堆滿就放') : ''}` : (s.k ? '爆擊時' : `機率 ${s.q ?? 100}%`) + (f(s, 'c', 0) ? `，冷卻 ${f(s, 'c', 0)} 秒` : ''),
        now.every.has(s) ? `平均 ${now.every.get(s).toFixed(1)} 秒放一次` : '',
        ...(s.t === 'summon' ? [] : adds(s, DPM_MORE)),
    ].filter(Boolean).join('，');
    const day = new Date();
    return {
        n: name, d: `${day.getFullYear()}/${day.getMonth() + 1}/${day.getDate()}`, g: goal, v: now.total,
        st: { lo: eqNum('Pmin') || 0, P: eqNum('P'), M: eqNum('M'), p: span('p'), A: span('A'), a: span('a'), D: eqNum('D'), BD: eqNum('BD'), cr: eqNum('cr'), cmin: eqCritDmg('cmin', 120) + 100, cmax: eqCritDmg('cmax', 150) + 100, ied: eqNum('ied') },
        sk: [...now.part].filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]).map(([s, v]) => [s.t, String(s.n || DPM_TYPES[s.t][0]), v / now.total, how(s)]),
        bf: [...buffs, ...dpm.list.filter(s => s.t === 'buff' && s.in && !s.on)].filter(s => DPM_BUFF.some(k => parseFloat(s[k]))).map(s => {
            const w = now.up.get(s) ?? (dpmDrawer(s) ? 0 : dpmUptime(s));
            return [String(s.n || '沒有名稱'), adds(s, DPM_BUFF).join('、') + (!s.on ? '（沒開，已扣掉）' : w < 1 ? `，${(w * 100).toFixed(0)}% 的時間` : ''), gain.has(s) ? Math.round(gain.get(s) * 1000) / 10 : null]; // 第三個：DPM 多幾 %，舊卡片沒有
        }),
        list: cloneData(dpm.list),
    };
}

// 能力：[代號, 名稱, 單位]，反推的能力可能是範圍
const CARD_ST = [['P','最大表攻',''],['lo','最小表攻',''],['M','主屬性',''],['p','主屬性 %','%'],['A','攻擊力',''],['a','攻擊力 %','%'],['D','總傷害','%'],['BD','BOSS 傷害','%'],['cr','爆擊率','%'],['cmin','最小爆傷','%'],['cmax','最大爆傷','%'],['ied','無視防禦','%']];
const cardVal = (v, unit) => escapeHtml(Array.isArray(v) ? v.join('～') + unit : v + unit);

// 能不能直接比傷害：目標要一樣，而且最小表攻都有填或都沒填
const cardWhyNot = (a, b) => (a.g !== b.g ? '目標不同' : !a.st.lo !== !b.st.lo ? '最小表攻沒填' : '');

// 一張卡片的內容，畫面和複製的圖片共用
function cardHtml(x) {
    const s = x.st, box = (n, v) => `<div>${n}<b>${v}</b></div>`, max = Math.max(...x.sk.map(k => k[2]), 1e-9);
    return `<div class="dcard"><div class="dcard-head"><strong>${escapeHtml(x.n)}</strong><span>${escapeHtml(x.d)}</span></div>
        <div class="dcard-box dcard-dpm"><span>每分鐘傷害（${escapeHtml(x.g)}）</span><div><b>${dpmText(x.v * 60)}</b><span>每秒 ${dpmText(x.v)}</span></div>${s.lo ? '' : '<em>沒填最小表攻，會偏高</em>'}</div>
        <div class="dcard-box dcard-st">${box('表攻', cardVal(s.lo ? `${s.lo}～${s.P}` : s.P, '')) + box('主屬性', cardVal(s.M, '')) + box('主屬性', cardVal(s.p, '%'))
            + box('攻擊力', cardVal(s.A, '')) + box('攻擊力', cardVal(s.a, '%')) + box('總傷／BOSS 傷', `${cardVal(s.D, '%')}／${cardVal(s.BD, '%')}`)
            + box('爆擊率', cardVal(s.cr, '%')) + box('爆傷', cardVal(`${s.cmin}～${s.cmax}`, '%')) + box('無視防禦', cardVal(s.ied, '%'))}</div>
        <div class="dcard-box">${x.sk.map(([, n, v, how]) => `<div class="dcard-sk"><div><b>${escapeHtml(n)}</b><b>${(v * 100).toFixed(0)}%</b></div><i><u style="width:${v / max * 100}%"></u></i><span>${escapeHtml(how)}</span></div>`).join('')}</div>
        ${x.bf.length ? `<div class="dcard-box dcard-bf">${x.bf.some(b => Number.isFinite(b[2])) ? '<div class="dcard-th"><span>buff（各自單獨算，不能相加）</span><span>DPM</span></div>' : ''}${x.bf.map(([n, t, up]) => `<div><div><b>${escapeHtml(n)}</b><span>${escapeHtml(t)}</span></div>${Number.isFinite(up) ? `<em>+${up.toFixed(1)}%</em>` : ''}</div>`).join('')}</div>` : ''}
        <p>楓星工具箱　站著一直打的估算，僅供參考</p></div>`;
}

// 兩張卡片只列不一樣的地方
function cardCompareHtml(a, b) {
    const why = cardWhyNot(a, b), rows = [], vague = [];
    const pct = (b.v / a.v - 1) * 100, tag = (v, t) => (v ? `<em class="${v > 0 ? 'up' : 'down'}">${v > 0 ? '+' : ''}${t}</em>` : '');
    const row = (n, x, y, t = '') => rows.push(`<tr><td>${n}</td><td>${x}</td><td>${y}${t}</td></tr>`);
    row('每分鐘傷害', `<b>${dpmText(a.v * 60)}</b>`, `<b>${dpmText(b.v * 60)}</b>`, !why && Math.abs(pct) >= 0.05 ? tag(pct, pct.toFixed(1) + '%') : '');
    if (a.g !== b.g) row('目標', escapeHtml(a.g), escapeHtml(b.g));
    CARD_ST.forEach(([k, name, unit]) => {
        const x = [a.st[k]].flat(), y = [b.st[k]].flat();
        if (x[0] === y[0] && x.at(-1) === y.at(-1)) return;
        // 反推的範圍有重疊，就不能確定有沒有變
        if ((x.length > 1 || y.length > 1) && x[0] <= y.at(-1) && y[0] <= x.at(-1)) { vague.push(name); return; }
        const show = (v, raw) => (k === 'lo' && !v[0] ? '沒填' : cardVal(raw, unit));
        const diff = Math.round((y[0] - x[0]) * 100) / 100;
        row(eqBare(name), show(x, a.st[k]), show(y, b.st[k]), x.length > 1 || y.length > 1 || (k === 'lo' && !(x[0] && y[0])) ? '' : tag(diff, diff + unit));
    });
    // 技能和 buff 用種類加名稱對應；同名的照順序
    const side = card => {
        const m = new Map(), put = (key, name, text) => { let k = key; while (m.has(k)) k += '\u0000'; m.set(k, [name, text]); };
        [...card.sk].sort((p, q) => (p[3] < q[3] ? -1 : 1)).forEach(([t, n, , how]) => put(`${t}:${n}`, n, how));
        card.bf.forEach(([n, t]) => put(`buff:${n}`, n, t));
        return m;
    };
    const x = side(a), y = side(b);
    new Set([...x.keys(), ...y.keys()]).forEach(k => {
        const p = x.get(k), q = y.get(k);
        if (p?.[1] !== q?.[1]) row(escapeHtml((p || q)[0]), escapeHtml(p?.[1] ?? '沒有'), escapeHtml(q?.[1] ?? '沒有'));
    });
    const notes = [
        !why ? '' : `<p class="eq-hint eq-warn">${a.g !== b.g ? '目標不同' : '其中一張沒填最小表攻'}，不能直接比高低，所以不顯示 %。</p>`,
        vague.length ? `<p class="eq-hint">${vague.join('、')}還有多種可能，看不出有沒有變，沒有列出來。</p>` : '',
        rows.length === 1 && !vague.length ? '<p class="eq-hint">兩張的能力和技能都一樣。</p>' : '',
    ].join('');
    return `<h5>比較兩張卡片（只列不一樣的）</h5><table class="card-cmp"><thead><tr><th></th><th>${escapeHtml(a.n)}</th><th>${escapeHtml(b.n)}</th></tr></thead><tbody>${rows.join('')}</tbody></table>${notes}`;
}

function renderCards() {
    const cur = cards[cardOpen], other = cards[cardCmp];
    eqEl('card-save').textContent = cardRename ? '確定改名' : '＋ 存下現在的設定';
    eqEl('card-cancel').style.display = cardRename ? '' : 'none';
    // 照每分鐘傷害由高到低排，只影響顯示，存的順序不變
    eqEl('card-list').innerHTML = cards.map((x, i) => [x, i]).sort((a, b) => b[0].v - a[0].v).map(([x, i]) => {
        const pct = cur ? (x.v / cur.v - 1) * 100 : 0;
        const diff = !cur || x === cur ? '' : cardWhyNot(cur, x) ? `<span>${cardWhyNot(cur, x)}</span>` : Math.abs(pct) < 0.05 ? '<span>一樣</span>' : `<em class="${pct > 0 ? 'up' : 'down'}">${pct > 0 ? '+' : ''}${pct.toFixed(1)}%</em>`;
        return `<div class="card-item${x === cur ? ' on' : x === other ? ' cmp' : ''}"><button data-card="${i}" aria-pressed="${x === cur}"><span>${escapeHtml(x.n)}</span><b>${dpmText(x.v * 60)}</b>${diff || `<span>${escapeHtml(x.d)}</span>`}</button>${cur && x !== cur ? `<button class="card-vs" data-vs="${i}">${x === other ? '取消比較' : '比較'}</button>` : ''}</div>`;
    }).join('') || '<p class="eq-hint">還沒有卡片。</p>';
    eqEl('card-view').innerHTML = !cur ? '' : `<div class="card-open"><div>${cardHtml(cur)}<div class="card-btns"><button class="calc-btn btn-blue" data-do="copy">複製圖片</button><button class="calc-btn btn-gray" data-do="apply">套用技能</button><button class="calc-btn btn-gray" data-do="rename">改名</button><button class="calc-btn btn-gray" data-do="del">刪除</button></div></div>${other ? `<div class="card-side">${cardCompareHtml(cur, other)}</div>` : ''}</div>`;
}

// 套用卡片：卡片的技能照原樣放回，現在有、卡片沒有的接在後面，改成不算進傷害
function cardMerge(saved, current) {
    const list = cloneData(saved), rest = [...list], extra = [], to = new Map(); // to：現在的 buff 編號 → 套用後的 buff
    // 種類和名稱相同就是同一個；沒取名字的要內容全部相同
    const key = s => (s.n ? `${s.t}:${s.n}` : `${s.t}|${JSON.stringify(Object.entries(s).filter(([k]) => !['on', 'x', 'u', 'b', 'pid', 'pv'].includes(k)).sort())}`);
    cloneData(current).forEach(s => {
        const i = rest.findIndex(y => (s.pid && y.pid === s.pid) || key(y) === key(s)), // 常用 buff 改過名也算同一個
             same = i >= 0 ? rest.splice(i, 1)[0] : null;
        if (s.u) to.set(s.u, same || s);
        if (!same) extra.push(s);
    });
    let id = Math.max(0, ...list.map(s => s.u || 0));
    extra.forEach(s => {
        if (s.t === 'buff') { delete s.u; if (s.in) s.on = 1; else delete s.on; } // 「已計入」的保持勾選才不會影響傷害
        else if (s.t === 'main') delete s.on;
        else s.x = 1;
    });
    extra.filter(s => s.t === 'buff').forEach(s => { s.u = ++id; });
    // 會抽到的 buff 換成新的編號；卡片裡沒有人抽的 buff 不接上去，否則卡片的結果會變
    extra.filter(s => s.b).forEach(s => {
        const b = to.get(s.b);
        if (b && (extra.includes(b) || list.some(y => y.b && y.b === b.u))) s.b = b.u; else delete s.b;
    });
    return [...list, ...extra];
}

function cardSave() {
    const name = eqEl('card-name').value.trim();
    if (cardRename) {
        if (!name) { alert('請輸入卡片名稱！'); return; }
        cards[cardOpen].n = name;
        cardRename = false;
    } else {
        if (!dpmNow) { alert('還算不出每分鐘傷害，請先填好「我的角色」和一個主要技能。'); return; }
        if (cards.length >= CARD_LIMIT) { alert(`每個角色最多 ${CARD_LIMIT} 張卡片，請先刪掉不用的。`); return; }
        cards.push(cardMake(name || `${eqChars[eqCur].name} ${cards.length + 1}`));
        cardOpen = cards.length - 1;
        cardCmp = -1;
        showToast('✅ 已存成卡片');
    }
    eqEl('card-name').value = '';
    renderCards();
    cardStore();
}

function initCards() {
    eqEl('card-save').addEventListener('click', cardSave);
    eqEl('card-name').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) cardSave(); }); // 選字中的 Enter 不算
    eqEl('card-cancel').addEventListener('click', () => { cardRename = false; eqEl('card-name').value = ''; renderCards(); });
    eqEl('card-list').addEventListener('click', e => {
        const { card, vs } = e.target.closest('button')?.dataset || {};
        if (card !== undefined) { cardOpen = Number(card) === cardOpen ? -1 : Number(card); cardCmp = -1; } // 再點一次就收起
        else if (vs !== undefined) cardCmp = Number(vs) === cardCmp ? -1 : Number(vs);
        else return;
        if (cardRename) { cardRename = false; eqEl('card-name').value = ''; }
        renderCards();
    });
    eqEl('card-view').addEventListener('click', e => {
        const act = e.target.dataset.do, x = cards[cardOpen];
        if (act === 'copy') copyHtmlAsImage(cardHtml(x), e.target, 560);
        else if (act === 'rename') { cardRename = true; eqEl('card-name').value = x.n; renderCards(); eqEl('card-name').focus(); }
        else if (act === 'apply') {
            const list = cardMerge(x.list, dpm.list);
            if (list.length > DPM_LIMIT) { alert(`卡片的技能加上現在的，會超過 ${DPM_LIMIT} 個。請先在 DPM 估算刪掉不用的，再套用。`); return; }
            if (dpm.list.length && !confirm('要套用這張卡片的技能和 buff 嗎？\n同名的會換成卡片裡的數字；卡片裡沒有的會留著，只是取消勾選。角色能力不變。')) return;
            eqEl('dpm').value = JSON.stringify({ list });
            dpmLoad();
            renderEquip();
            triggerAutoSave();
            showToast('✅ 已套用技能和 buff');
        } else if (act === 'del') {
            if (!confirm(`確定要刪除卡片「${x.n}」嗎？`)) return;
            cards.splice(cardOpen, 1);
            cardOpen = cardCmp = -1;
            cardRename = false;
            eqEl('card-name').value = '';
            renderCards();
            cardStore();
        }
    });
}

// 建立表格並綁定事件（要在還原個人設定之前執行，欄位才存在）
function initEquip() {
    if (window.skillSpeed) eqEl('dpm-how').textContent = '每秒幾次和施放秒數，按旁邊的「測速」'; // 桌面版
    eqEl('tb').innerHTML = EQ_ROWS.map(([k, n, , q]) => `<tr id="eq-r-${k}"><td>${n}</td><td><input id="eq-amt-${k}" type="number" inputmode="decimal" class="cloud-input" value="${q}" aria-label="${n} 數量"></td><td></td><td class="eq-bar"></td></tr>`).join('');
    eqEl('cmp').innerHTML = EQ_CMP.map(([k, n]) => `<tr><td>${n}</td>${Object.entries(EQ_COLS).map(([c, label]) => `<td><input id="eq-${c}-${k}" type="number" inputmode="decimal" class="cloud-input" aria-label="${label} ${n}"></td>`).join('')}</tr>`).join('');

    document.getElementById('equip-calc').addEventListener('input', e => {
        if (e.target.id === 'eq-name' || e.target.id === 'eq-card-name') return;
        if (e.target.id === 'eq-char-sel') { // 切換角色；不放棄填到一半的內容就選回原本的
            if (eqCanLeave()) eqShowChar(Number(e.target.value)); else e.target.value = eqCur;
            return;
        }
        if (e.target.dataset.pmin !== undefined) { eqEl('dpm-nomin-msg').textContent = ''; return; } // 按「填上」才採用
        const goal = e.target.dataset.goal;
        if (goal) eqEl(goal).value = e.target.value; // DPM 估算的目標和「能力價值」是同一個設定
        if (e.target.id === 'eq-boss' || goal === 'boss') eqEl('def').value = e.target.value;
        if (goal) { dpmGoalRender(); return; }
        if (e.target.dataset.preset !== undefined) { if (e.target.value) { dpmAddPreset(e.target.value); renderEquip(); triggerAutoSave(); } return; }
        if (e.target.dataset.ph) { eqPhCheck(e.target); renderEquip(); triggerAutoSave(); return; }
        if (e.target.dataset.dpm) { dpmInput(e.target); renderEquip(); triggerAutoSave(); return; }
        if (e.target.id.startsWith('eq-n-')) { eqEl('form-msg').textContent = ''; eqUpdateSteps(); return; } // 還沒完成，不影響結果
        renderEquip();
    });
    // 幻影俠盜：按技能名稱，把 DPM 估算的數字填進三格
    eqEl('ph-pick').addEventListener('click', e => {
        const s = eqPhSkills()[e.target.dataset.phSkill];
        if (!s) return;
        eqPhFill(s);
        renderEquip();
        triggerAutoSave();
    });
    // DPM 估算：新增、刪除技能
    eqEl('dpm-list').addEventListener('click', e => {
        const { add, del, speed } = e.target.dataset;
        if (speed !== undefined) { // 等桌面版測這個技能，測到直接填
            dpmWait = dpm.list[speed];
            dpmGot = null;
            dpmDone = false;
            dpmFail = '';
            renderDpmGot();
            eqEl('dpm-got').scrollIntoView({ block: 'nearest' });
            window.skillSpeed.open(!!dpmWait.o); // true = 測放一次幾秒
            return;
        }
        if (add) { if (dpm.list.length >= DPM_LIMIT) { alert(`最多只能有 ${DPM_LIMIT} 個技能！`); return; } dpm.list.push(add === 'buff' ? { t: add, on: 1 } : add === 'cd' ? { t: add, o: 1 } : { t: add }); }
        else if (del !== undefined) dpm.list.splice(Number(del), 1);
        else return;
        dpmChanged();
        renderEquip();
        triggerAutoSave();
        if (add) document.querySelector(`#eq-dpm-list [data-dpm="n"][data-i="${dpm.list.length - 1}"]`).focus();
    });
    eqEl('dpm-list').addEventListener('pointerdown', dpmDragStart);
    eqEl('dpm-list').addEventListener('keydown', e => { // 鍵盤：停在 ☰ 上按上下鍵
        const row = e.target.closest('[data-grip]')?.closest('.dpm-row'), up = e.key === 'ArrowUp';
        const to = up ? row?.previousElementSibling : row?.nextElementSibling;
        if (!row || (!up && e.key !== 'ArrowDown')) return;
        e.preventDefault();
        if (!to?.classList.contains('dpm-row')) return;
        const s = dpm.list[row.dataset.row];
        if (up) to.before(row); else to.after(row);
        dpmReorder();
        document.querySelector(`#eq-dpm-list [data-grip="${dpm.list.indexOf(s)}"]`).focus();
    });
    // 把測速的結果填進選的技能
    eqEl('dpm-got').addEventListener('click', e => {
        const to = e.target.dataset.got;
        if (to === undefined) return;
        const add = Object.hasOwn(DPM_TYPES, to);
        if (add && dpm.list.length >= DPM_LIMIT) { alert(`最多只能有 ${DPM_LIMIT} 個技能！`); return; }
        if (add) dpm.list.push({ t: to, ...(dpmGot.k === 'd' ? { o: 1 } : {}), [dpmGot.k]: dpmGot.v });
        else if (to !== 'no' && dpm.list[to]) dpm.list[to][dpmGot.k] = dpmGot.v;
        dpmGot = dpmWait = null;
        dpmFail = '';
        dpmChanged();
        renderEquip();
        triggerAutoSave();
    });
    ['boss', 'curse'].forEach(k => { document.querySelector(`[data-goal="${k}"]`).innerHTML = eqEl(k).innerHTML; });
    ['seg', 'dpm-goal'].forEach(id => eqEl(id).addEventListener('click', e => {
        if (!e.target.dataset.v) return;
        eqEl('mode').value = e.target.dataset.v;
        if (id === 'dpm-goal') { dpmGoalRender(); return; }
        renderEquip();
        triggerAutoSave();
    }));
    // 只補最小表攻，不用整組重抄
    const setPmin = () => {
        const box = document.querySelector('[data-pmin]'), v = parseFloat(box.value) || 0;
        if (!(v > 0) || v > eqNum('P')) { eqEl('dpm-nomin-msg').textContent = v > 0 ? '比最大表攻還大，請檢查。' : '請填數字。'; return; }
        eqEl('Pmin').value = v;
        box.value = '';
        renderEquip();
        triggerAutoSave();
        showToast('已填上最小表攻');
    };
    document.querySelector('[data-pmin-ok]').addEventListener('click', setPmin);
    document.querySelector('[data-pmin]').addEventListener('keydown', e => { if (e.key === 'Enter') setPmin(); });
    eqEl('dpm-diff').addEventListener('click', e => { if (e.target.dataset.diff !== undefined) { dpmDiff = null; renderDpmDiff(); } });
    eqEl('btn-edit').addEventListener('click', () => { dpmWas = dpmSnap(); eqOpenForm(); renderEquip(); eqEl('n-B').focus(); });
    eqEl('btn-cancel').addEventListener('click', () => { eqEditing = false; renderEquip(); });
    eqEl('btn-done').addEventListener('click', eqCommitForm);
    eqEl('char-add').addEventListener('click', () => eqOpenNaming('add'));
    eqEl('char-rename').addEventListener('click', () => eqOpenNaming('rename'));
    eqEl('char-del').addEventListener('click', eqDeleteChar);
    eqEl('name-ok').addEventListener('click', eqSaveName);
    eqEl('name').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) eqSaveName(); }); // 選字中的 Enter 不算
    eqEl('name-cancel').addEventListener('click', () => { eqNaming = ''; renderEquipCharBar(); });
    // 校正：換成新的紀錄 list；clear 同時清空正在填的這件
    const setCals = (list, clear) => {
        eqEl('cals').value = list.length ? JSON.stringify(list) : '';
        if (clear) EQ_CAL.forEach(id => { eqEl(id).value = ''; });
        renderEquip();
        triggerAutoSave();
    };
    eqEl('btn-cal-add').addEventListener('click', () => { setCals([...eqSavedCals(), eqDraftCal()], true); eqEl('cx').focus(); });
    eqEl('btn-cal-clear').addEventListener('click', () => {
        if (confirm('要清空全部校正嗎？清空後 % 的範圍可能會變大。')) setCals([], true);
    });
    dpmLoad();
    cardLoad();
    initCards();
    eqEl('cal-list').addEventListener('click', e => {
        const i = e.target.dataset.cal;
        if (i !== undefined) setCals(eqSavedCals().filter((_, n) => n !== Number(i)), false);
    });
    // 清空裝備比較的三欄，不影響角色數值
    eqEl('btn-clear').addEventListener('click', () => {
        EQ_CMP_IDS.forEach(id => { eqEl(id).value = ''; });
        renderEquip();
        triggerAutoSave();
    });
    renderEquip();
}

// ==========================================================================
// 📊 經驗計算
// ==========================================================================

// --- 全域狀態 ---
let selectedMinutes   = 10;    // 預設計時長度（分鐘）
let timerInterval     = null;  // 計時 setInterval
let timerSeconds      = 0;     // 已計時秒數
let timerStartTime    = null;  // 計時開始的時間戳記（用於背景節流時仍能正確計時）
let timerWorker       = null;  // Web Worker 計時器
let countdownInterval = null;  // 倒數計時 setInterval
let captureStream     = null;  // 螢幕分享 MediaStream（左右共用）
let captureRegion     = null;  // 經驗值框選座標 {x, y, w, h}
let startCanvas       = null;  // 起始經驗截圖 canvas
let endCanvas         = null;  // 結束經驗截圖 canvas
let captureRegionMeso = null;  // 楓幣框選座標 {x, y, w, h}
let startCanvasMeso   = null;  // 起始楓幣截圖 canvas
let endCanvasMeso     = null;  // 結束楓幣截圖 canvas
let captureWithMeso   = false; // 是否同時截楓幣（對應勾選狀態）
let timedMinutes      = 0;     // 這次計時開始當下選的時間（計時後才改選，不影響桑拿經驗的判斷）
let timerCountingDown = false; // 是否還在開始前的倒數（含截起始截圖），此時按停止視為取消
let timerRunId        = 0;     // 每次開始/取消都會加 1，用來判斷截圖等待期間是否已被取消
let timerAutoStop     = false; // 本次是否為時間到自動停止（決定是否自動解析）
let lastExpResult     = null;  // 目前顯示的結果 { source: 'timer' | 'meter', seconds, exp, meso, sauna }，meso 為 null 代表沒有楓幣；儲存紀錄用這份
let meterBusy         = false; // 測量器截圖辨識中

// --- 初始化：從 localStorage 還原上次框選座標 ---
(function initExpCalc() {
    // 還原經驗值框選座標
    const saved = localStorage.getItem('maple_capture_region');
    if (saved) {
        try {
            captureRegion = JSON.parse(saved);
            updateCaptureCoordsEl('capture-coords', captureRegion);
            document.getElementById('capture-preview').innerText = '已有上次框選座標，請先授權';
            document.getElementById('btn-capture-select').innerText = '授權並截圖';
        } catch(e) {}
    }
    // 還原楓幣框選座標
    const savedMeso = localStorage.getItem('maple_capture_region_meso');
    if (savedMeso) {
        try {
            captureRegionMeso = JSON.parse(savedMeso);
            updateCaptureCoordsEl('capture-coords-meso', captureRegionMeso);
            document.getElementById('capture-preview-meso').innerText = '已有上次框選座標，請先授權';
            document.getElementById('btn-capture-select-meso').innerText = '授權並截圖';
        } catch(e) {}
    }
})();

// --- 勾選「同時截楓幣」：控制右欄 UI 狀態 ---

// 勾選變動事件
function onMesoEnabledChange(e) {
    captureWithMeso = e.target.checked;
    // 存到 localStorage（雲端由 triggerAutoSave 負責）
    applyMesoEnabledUI(captureWithMeso);
}

// 套用楓幣啟用/停用 UI（勾選 checkbox 或從雲端還原時共用）
function applyMesoEnabledUI(enabled) {
    // 右欄框選整區
    const panel = document.getElementById('meso-capture-panel');
    if (panel) {
        panel.style.opacity        = enabled ? '1'    : '0.35';
        panel.style.pointerEvents  = enabled ? 'auto' : 'none';
    }
    // 四格截圖預覽中的楓幣格
    ['ocr-meso-start-wrap','ocr-meso-end-wrap'].forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.style.opacity       = enabled ? '1'    : '0.35';
            el.style.pointerEvents = enabled ? 'auto' : 'none';
        }
    });
    // 楓幣輸入框
    ['ocr-meso-start-input-wrap','ocr-meso-end-input-wrap'].forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.style.opacity       = enabled ? '1'    : '0.35';
            el.style.pointerEvents = enabled ? 'auto' : 'none';
        }
    });
    // 楓幣結果列
    const mesoResult = document.getElementById('meso-result-section');
    if (mesoResult) mesoResult.style.display = (enabled || lastExpResult?.meso != null) ? '' : 'none';
}

// --- 框選與截圖 ---

// 通用版授權並框選（target = 'exp' 或 'meso'）
// 左右共用同一個 captureStream，授權只做一次
async function startCaptureSelect(target = 'exp') {
    try {
        const isMeso    = target === 'meso';
        const btnId     = isMeso ? 'btn-capture-select-meso' : 'btn-capture-select';
        const region    = isMeso ? captureRegionMeso          : captureRegion;
        const btnText   = document.getElementById(btnId).innerText;
        const needReselect = btnText === '重新框選';

        // 如果已有 stream 且還活著，不重新授權（左右共用）
        if (!captureStream || captureStream.getTracks().every(t => t.readyState === 'ended')) {
            captureStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
            captureStream.getTracks()[0].addEventListener('ended', () => {
                captureStream = null;
                // 兩欄按鈕都回到未授權狀態
                document.getElementById('btn-capture-select').innerText =
                    captureRegion ? '授權並截圖' : '授權並框選';
                document.getElementById('btn-capture-select-meso').innerText =
                    captureRegionMeso ? '授權並截圖' : '授權並框選';
                document.getElementById('capture-preview').innerText      = '授權已結束';
                document.getElementById('capture-preview-meso').innerText = '授權已結束';
                document.getElementById('btn-preview-exp').disabled  = true;
                document.getElementById('btn-preview-meso').disabled = true;
            });
        }

        // 需要重新框選或尚無座標 → 進框選流程
        if (needReselect || !region) {
            showSelectionOverlay(target);
        } else {
            // 有上次座標且非重新框選 → 直接截圖預覽
            await takePreviewShot(target);
            document.getElementById(btnId).innerText = '重新框選';
            // 截圖成功後啟用「重新截圖」按鈕
            document.getElementById(isMeso ? 'btn-preview-meso' : 'btn-preview-exp').disabled = false;
        }
    } catch(e) {
        alert('授權失敗或已取消：' + e.message);
    }
}

// 顯示全螢幕框選 overlay（target = 'exp' 或 'meso'）
function showSelectionOverlay(target = 'exp') {
    const isMeso    = target === 'meso';
    const labelText = isMeso
        ? '🪙 拖曳框選楓幣區域，放開滑鼠完成選取'
        : '🖱 拖曳框選經驗值區域，放開滑鼠完成選取';

    let vidW = 0;
    let vidH = 0;

    const overlay = document.createElement('div');
    overlay.id = 'capture-overlay';
    overlay.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;z-index:99999;background:#000;display:flex;flex-direction:column;';

    const titleBar = document.createElement('div');
    titleBar.style.cssText = 'background:rgba(0,0,0,0.85);padding:10px 16px;font-size:13px;color:#aaa;display:flex;justify-content:space-between;align-items:center;flex-shrink:0;';
    titleBar.innerHTML = `
        <span>${labelText}</span>
        <div style="display:flex;gap:8px;align-items:center;">
            <label style="font-size:12px;color:#aaa;">縮放</label>
            <input type="range" id="zoom-slider" min="100" max="300" value="100" style="width:80px;cursor:pointer;">
            <button id="btn-change-window" style="background:#1e88e5;border:none;color:white;padding:6px 14px;border-radius:6px;cursor:pointer;font-size:12px;font-weight:bold;">🔄 更換視窗</button>
            <button id="btn-cancel-select" style="background:#e55353;border:none;color:white;padding:6px 14px;border-radius:6px;cursor:pointer;font-size:12px;font-weight:bold;">✕ 取消</button>
        </div>
    `;
    overlay.appendChild(titleBar);

    const videoWrap = document.createElement('div');
    videoWrap.style.cssText = 'position:relative;flex:1;overflow:auto;cursor:crosshair;background:#000;';

    const video = document.createElement('video');
    video.srcObject = captureStream;
    video.autoplay  = true;
    video.style.cssText = 'width:100%;height:auto;display:block;background:#000;';
    videoWrap.appendChild(video);

    const loadingMask = document.createElement('div');
    loadingMask.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.7);display:flex;align-items:center;justify-content:center;font-size:16px;color:#aaa;z-index:10;pointer-events:all;cursor:default;';
    loadingMask.innerText = '載入中...';
    videoWrap.appendChild(loadingMask);

    const selBox = document.createElement('div');
    selBox.style.cssText = 'position:absolute;border:2px solid #4dae4c;background:rgba(77,174,76,0.15);pointer-events:none;display:none;';
    videoWrap.appendChild(selBox);

    overlay.appendChild(videoWrap);
    document.body.appendChild(overlay);

    requestAnimationFrame(() => {

        document.getElementById('zoom-slider').addEventListener('input', (e) => {
            video.style.width = e.target.value + '%';
        });

        document.getElementById('btn-cancel-select').addEventListener('click', () => {
            document.body.removeChild(overlay);
        });

        // 更換視窗：停止舊 stream，重新授權，再進框選
        document.getElementById('btn-change-window').addEventListener('click', async () => {
            document.body.removeChild(overlay);
            try {
                if (captureStream) captureStream.getTracks().forEach(t => t.stop());
                captureStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
                captureStream.getTracks()[0].addEventListener('ended', () => {
                    captureStream = null;
                    document.getElementById('btn-capture-select').innerText =
                        captureRegion ? '授權並截圖' : '授權並框選';
                    document.getElementById('btn-capture-select-meso').innerText =
                        captureRegionMeso ? '授權並截圖' : '授權並框選';
                    document.getElementById('capture-preview').innerText      = '授權已結束';
                    document.getElementById('capture-preview-meso').innerText = '授權已結束';
                    document.getElementById('btn-preview-exp').disabled  = true;
                    document.getElementById('btn-preview-meso').disabled = true;
                });
                showSelectionOverlay(target);
            } catch(e) {
                alert('授權失敗或已取消：' + e.message);
            }
        });

        video.addEventListener('playing', () => {
            vidW = video.videoWidth;
            vidH = video.videoHeight;
            loadingMask.remove();
        }, { once: true });

        let startX, startY, isDragging = false;

        videoWrap.addEventListener('mousedown', (e) => {
            if (loadingMask.parentNode) return;
            isDragging = true;
            const rect = videoWrap.getBoundingClientRect();
            startX = e.clientX - rect.left + videoWrap.scrollLeft;
            startY = e.clientY - rect.top  + videoWrap.scrollTop;
            selBox.style.cssText = `position:absolute;border:2px solid #4dae4c;background:rgba(77,174,76,0.15);pointer-events:none;display:block;left:${startX}px;top:${startY}px;width:0;height:0;`;
            e.preventDefault();
        });

        videoWrap.addEventListener('mousemove', (e) => {
            if (!isDragging) return;
            const rect = videoWrap.getBoundingClientRect();
            const cx = e.clientX - rect.left + videoWrap.scrollLeft;
            const cy = e.clientY - rect.top  + videoWrap.scrollTop;
            const w  = cx - startX, h = cy - startY;
            selBox.style.left   = (w < 0 ? cx : startX) + 'px';
            selBox.style.top    = (h < 0 ? cy : startY) + 'px';
            selBox.style.width  = Math.abs(w) + 'px';
            selBox.style.height = Math.abs(h) + 'px';
        });

        videoWrap.addEventListener('mouseup', (e) => {
            if (!isDragging) return;
            isDragging = false;

            const selRect = selBox.getBoundingClientRect();
            if (selRect.width < 10 || selRect.height < 10) return;

            const videoRect = video.getBoundingClientRect();
            const scaleX = vidW / videoRect.width;
            const scaleY = vidH / videoRect.height;

            const selLeft = parseFloat(selBox.style.left);
            const selTop  = parseFloat(selBox.style.top);

            const newRegion = {
                x: Math.max(0, Math.round(selLeft * scaleX)),
                y: Math.max(0, Math.round(selTop  * scaleY)),
                w: Math.round(parseFloat(selBox.style.width)  * scaleX),
                h: Math.round(parseFloat(selBox.style.height) * scaleY),
            };
            newRegion.w = Math.min(newRegion.w, vidW - newRegion.x);
            newRegion.h = Math.min(newRegion.h, vidH - newRegion.y);

            if (isMeso) {
                // 儲存楓幣框選座標
                captureRegionMeso = newRegion;
                localStorage.setItem('maple_capture_region_meso', JSON.stringify(captureRegionMeso));
                updateCaptureCoordsEl('capture-coords-meso', captureRegionMeso);
            } else {
                // 儲存經驗值框選座標
                captureRegion = newRegion;
                localStorage.setItem('maple_capture_region', JSON.stringify(captureRegion));
                updateCaptureCoordsEl('capture-coords', captureRegion);
            }

            document.body.removeChild(overlay);
            takePreviewShot(target);

            // 框選完成後更新按鈕文字與啟用「重新截圖」
            const btnId = isMeso ? 'btn-capture-select-meso' : 'btn-capture-select';
            document.getElementById(btnId).innerText = '重新框選';
            document.getElementById(isMeso ? 'btn-preview-meso' : 'btn-preview-exp').disabled = false;
        });

    });
}

// 顯示框選座標資訊（通用）
function updateCaptureCoordsEl(elId, region) {
    if (!region) return;
    const el = document.getElementById(elId);
    if (el) el.innerText = `X: ${region.x}　Y: ${region.y}　寬: ${region.w}　高: ${region.h}`;
}

// 截圖並顯示在對應的框選預覽區（target = 'exp' 或 'meso'）
async function takePreviewShot(target = 'exp') {
    const isMeso    = target === 'meso';
    const region    = isMeso ? captureRegionMeso : captureRegion;
    const previewId = isMeso ? 'capture-preview-meso' : 'capture-preview';
    if (!region || !captureStream) return;

    const canvas = await captureRegionToCanvas(region);
    if (!canvas) return;

    const el = document.getElementById(previewId);
    el.innerHTML = '';
    const img = document.createElement('img');
    img.src = canvas.toDataURL();
    img.style.cssText = 'width:100%;height:auto;border-radius:4px;display:block;';
    el.appendChild(img);
}

// 更新 OCR 解析按鈕狀態（需要：截圖都有 + 對應輸入框都空）
function updateOcrBtnState() {
    const btn      = document.getElementById('btn-ocr');
    const startVal = document.getElementById('ocr-start-val').value.trim();
    const endVal   = document.getElementById('ocr-end-val').value.trim();
    // 有截圖才可解析
    const hasExpScreenshots = startCanvas && endCanvas;
    // 輸入框空才可解析（避免覆蓋手動輸入）
    let allEmpty = startVal === '' && endVal === '';
    if (captureWithMeso) {
        const mesoStartVal = document.getElementById('ocr-start-val-meso').value.trim();
        const mesoEndVal   = document.getElementById('ocr-end-val-meso').value.trim();
        allEmpty = allEmpty && mesoStartVal === '' && mesoEndVal === '';
    }
    btn.disabled = !(hasExpScreenshots && allEmpty);
    // 重新截圖按鈕：有起始截圖且有結束截圖才可用
    const recapBtn = document.getElementById('btn-recapture-end');
    if (recapBtn) recapBtn.disabled = !(startCanvas && endCanvas);
}

// 重新截結束截圖：清空所有輸入欄位後重截結束截圖，再自動解析計算
// 時間與起始截圖不變
async function recaptureEnd() {
    if (!captureStream || !captureRegion) { showToast('⚠️ 請先授權並框選區域！'); return; }

    // 清空所有輸入欄位（截圖圖片保留）
    document.getElementById('ocr-start-val').value      = '';
    document.getElementById('ocr-end-val').value        = '';
    document.getElementById('ocr-start-val-meso').value = '';
    document.getElementById('ocr-end-val-meso').value   = '';

    clearExpResult(); // 重新辨識失敗時，不留著上一次的結果

    // 截新的結束截圖（經驗）
    endCanvas = await captureRegionToCanvas(captureRegion);
    showCanvasInEl(endCanvas, 'ocr-end-img');

    // 有勾楓幣時同時重截楓幣結束截圖
    if (captureWithMeso && captureRegionMeso) {
        endCanvasMeso = await captureRegionToCanvas(captureRegionMeso);
        showCanvasInEl(endCanvasMeso, 'ocr-end-img-meso');
    }

    updateOcrBtnState();

    // 自動解析（與計時結束時相同流程）
    await parseScreenshots();
}

// 解析截圖：有勾楓幣時四張 Promise.all 同時送，否則只送兩張
let ocrCooldown = false;
let ocrFailReason = ''; // 這次解析時辨識服務出錯的原因，空字串 = 服務正常（只是沒讀到數字）
async function parseScreenshots() {
    if (ocrCooldown) return;
    if (!startCanvas || !endCanvas) { showToast('⚠️ 請先完成截圖！'); return; }

    const btn = document.getElementById('btn-ocr');
    btn.disabled = true;
    btn.innerText = '解析中...';
    ocrFailReason = '';

    try {
        // 組合要解析的任務（有勾楓幣才加入楓幣兩張）
        const tasks = [
            ocrCanvas(startCanvas),
            ocrCanvas(endCanvas),
        ];
        if (captureWithMeso && startCanvasMeso && endCanvasMeso) {
            tasks.push(ocrCanvas(startCanvasMeso));
            tasks.push(ocrCanvas(endCanvasMeso));
        }

        // 同時送出所有解析任務
        const results = await Promise.all(tasks);

        if (results[0]) document.getElementById('ocr-start-val').value = results[0];
        if (results[1]) document.getElementById('ocr-end-val').value   = results[1];
        if (captureWithMeso && results[2]) document.getElementById('ocr-start-val-meso').value = results[2];
        if (captureWithMeso && results[3]) document.getElementById('ocr-end-val-meso').value   = results[3];

        btn.disabled = true;
        btn.innerText = '🔍 解析截圖';

        // 解析完成後，若對應欄位都有值則自動計算
        tryAutoCalculate();

        // 5 秒冷卻
        ocrCooldown = true;
        let countdown = 5;
        const cooldownInterval = setInterval(() => {
            btn.innerText = `冷卻中 ${countdown}s`;
            countdown--;
            if (countdown < 0) {
                clearInterval(cooldownInterval);
                ocrCooldown = false;
                btn.innerText = '🔍 解析截圖';
                updateOcrBtnState();
            }
        }, 1000);

    } catch(e) {
        btn.disabled = false;
        btn.innerText = '🔍 解析截圖';
        ocrCooldown = false;
    }
}

// 解析完後若欄位都有值自動計算（不跳 alert），無法計算時在計時器下方顯示原因
function tryAutoCalculate() {
    const val = id => document.getElementById(id).value.trim();
    const fields = [['ocr-start-val', '起始經驗'], ['ocr-end-val', '結束經驗']];
    if (captureWithMeso) fields.push(['ocr-start-val-meso', '起始楓幣'], ['ocr-end-val-meso', '結束楓幣']);
    const missing = fields.filter(([id]) => !val(id)).map(([, name]) => name);
    if (missing.length > 0) { showExpNotice(`${ocrFailReason ? ocrFailReason + '，' : ''}讀不到${missing.join('、')}，請手動輸入後按「確認並計算」`); return; }

    const start = parseFloat(val('ocr-start-val')) || 0, end = parseFloat(val('ocr-end-val')) || 0;
    if (end === start) { showExpNotice('經驗沒有增加，無法計算'); return; }
    if (end < start)   { showExpNotice('結束經驗小於起始經驗，可能是升級或辨識錯誤，請檢查數值'); return; }

    showExpNotice('');
    // 靜默計算（不跳 alert，直接更新結果）
    calculateExpResult(true);
}

// 在計時狀態後面顯示提示（自動停止時人通常在遊戲裡，所以留在畫面上而不是幾秒就消失）；空字串 = 清除
function showExpNotice(msg) {
    document.getElementById('timer-status').innerText = `已計時 ${formatTime(timerSeconds)}` + (msg ? `\n⚠️ ${msg}` : '');
}

// 截圖高度不足 60px 時等比放大
function resizeCanvas(src, targetHeight) {
    const scale = targetHeight / src.height;
    const dst = document.createElement('canvas');
    dst.width  = Math.round(src.width * scale);
    dst.height = targetHeight;
    dst.getContext('2d').drawImage(src, 0, 0, dst.width, dst.height);
    return dst;
}

// 外圍加一圈深色邊：文字貼著圖片邊緣時容易讀錯（經驗條的「[」會被讀成「1」，經驗多一千倍）
function padCanvas(src, size) {
    const dst = document.createElement('canvas');
    dst.width  = src.width  + size * 2;
    dst.height = src.height + size * 2;
    const ctx = dst.getContext('2d');
    ctx.fillStyle = '#333';
    ctx.fillRect(0, 0, dst.width, dst.height);
    ctx.drawImage(src, size, size);
    return dst;
}

const OCR_WAIT = 35000; // 辨識最多等幾毫秒；桌面版按快捷鍵時等 40 秒（MainForm.ShotByKey），要比它短

// 把 canvas 送到 PaddleOCR API，回傳 { text }（經驗計算與團隊分紅共用）
async function requestOcr(canvas) {
    // 只有經驗、楓幣這種小圖才放大加邊，販售截圖照原圖送
    const resized = canvas.height < 60 ? padCanvas(resizeCanvas(canvas, 60), 20) : canvas;
    const base64  = resized.toDataURL('image/png').split(',')[1];
    try {
        const res = await fetch('https://paddle-ocr.jack19950130.workers.dev', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ image: base64 }),
            signal: AbortSignal.timeout(OCR_WAIT), // 網路卡住時不要一直停在「辨識中」
        });
        return await res.json();
    } catch (e) {
        throw e.name === 'TimeoutError' ? new Error('OCR timeout') : e; // 和服務自己回報的逾時用同一個說明
    }
}

// 從辨識文字取出經驗值或楓幣，回傳純數字字串；不確定是哪個數字時回傳空字串，讓使用者自己填（不要猜，填錯不會有提示）
function extractOcrNumber(text) {
    const clean = m => m.replace(/,/g, '');
    // 0. 數字後面直接連著小數或 %，中間沒有「[」：括號可能被讀成 1 黏在一起（16639787[69.99%] → 16639787169.99%），不採用
    if (/^[\d,]+\s*\.\s*\d/.test(text) || /^[\d,][\d\s.,]*%/.test(text)) return '';
    // 1. 開頭就是數字
    const head = text.match(/^[\d,]+/);
    if (head) return clean(head[0]);
    // 2. 前面有冒號或其他文字：經驗值取緊鄰「[」前面的數字
    const beforeBracket = text.match(/(\d[\d,]*)\s*[\[［【]/);
    if (beforeBracket) return clean(beforeBracket[1]);
    // 3. 沒有「[」（例如楓幣）：整段剛好只有一個數字才採用
    const all = text.match(/\d[\d,]*/g) || [];
    return all.length === 1 ? clean(all[0]) : '';
}

// 呼叫 PaddleOCR API 解析 canvas
// 楓幣格式（1,123,456,789）和經驗值格式（:123456789[...]）共用同一解析邏輯
async function ocrCanvas(canvas) {
    try {
        const data = await requestOcr(canvas);
        if (typeof data.text !== 'string') throw new Error(data.error || 'no text'); // 服務出錯時沒有 text
        console.log('PaddleOCR結果：', data.text);
        // 取開頭連續數字（含逗號），去掉逗號後回傳純數字字串
        // 經驗值：:123456789[12.34%] → match "123456789"
        // 楓幣：1,123,456,789 → match "1,123,456,789" → "1123456789"
        const num = extractOcrNumber(data.text);
        console.log('解析數字：', num);
        return num;
    } catch (e) {
        // 原因由 tryAutoCalculate 顯示在計時器下方（會一直留著，從遊戲切回來也看得到）
        console.error("截圖解析失敗：", e);
        ocrFailReason = getOcrErrorReason(e.message);
        return '';
    }
}

// 擷取指定 region 到 canvas（通用，支援多組 region）
async function captureRegionToCanvas(region) {
    if (!region) return null;
    try {
        const track = captureStream.getVideoTracks()[0];

        if (typeof ImageCapture !== 'undefined') {
            const imageCapture = new ImageCapture(track);
            await new Promise(r => setTimeout(r, 300));
            const bitmap = await imageCapture.grabFrame();
            const canvas = document.createElement('canvas');
            canvas.width  = region.w;
            canvas.height = region.h;
            canvas.getContext('2d').drawImage(bitmap, region.x, region.y, region.w, region.h, 0, 0, region.w, region.h);
            return canvas;
        }

        // fallback：用 video 元素截圖
        return await new Promise(resolve => {
            const video = document.createElement('video');
            video.srcObject = captureStream;
            video.autoplay  = true;
            video.onplaying = () => {
                const canvas = document.createElement('canvas');
                canvas.width  = region.w;
                canvas.height = region.h;
                canvas.getContext('2d').drawImage(video, region.x, region.y, region.w, region.h, 0, 0, region.w, region.h);
                video.pause();
                resolve(canvas);
            };
        });

    } catch(e) {
        console.error('截圖例外：', e);
        showToast('⚠️ 截圖失敗，請重試');
        return null;
    }
}

// 將 canvas 顯示在指定元素內
function showCanvasInEl(canvas, elId) {
    const el = document.getElementById(elId);
    if (!el || !canvas) return;
    el.innerHTML = '';
    // 圖片置中顯示，點擊可放大
    el.style.cssText += 'display:flex;align-items:center;justify-content:center;';
    const img = document.createElement('img');
    img.src = canvas.toDataURL();
    img.style.cssText = 'max-width:100%;max-height:100%;object-fit:contain;border-radius:4px;cursor:zoom-in;';
    // 點擊圖片開啟 lightbox 放大
    img.addEventListener('click', () => showLightbox(canvas.toDataURL()));
    el.appendChild(img);
}

// Lightbox：全螢幕顯示截圖，點任意處關閉
function showLightbox(src) {
    const existing = document.getElementById('capture-lightbox');
    if (existing) existing.remove();

    const lb = document.createElement('div');
    lb.id = 'capture-lightbox';
    lb.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;z-index:99999;background:rgba(0,0,0,0.88);display:flex;align-items:center;justify-content:center;overflow:hidden;';

    const img = document.createElement('img');
    img.src = src;
    // transition 讓放大/還原有平滑過渡效果
    img.style.cssText = 'max-width:90vw;max-height:90vh;object-fit:contain;border-radius:8px;box-shadow:0 8px 32px rgba(0,0,0,0.8);cursor:zoom-in;transition:transform 0.2s ease;transform:scale(1);';

    // 用 dataset 記錄目前是否已放大
    img.dataset.zoomed = 'false';

    // 點圖片：切換放大兩倍 / 還原正常大小
    img.addEventListener('click', (e) => {
        e.stopPropagation(); // 避免事件冒泡到背景觸發關閉
        const zoomed = img.dataset.zoomed === 'true';
        img.style.transform = zoomed ? 'scale(1)' : 'scale(2)';
        img.style.cursor    = zoomed ? 'zoom-in' : 'zoom-out';
        img.dataset.zoomed  = zoomed ? 'false' : 'true';
    });

    lb.appendChild(img);
    // 點背景（圖片以外的地方）才關閉
    lb.addEventListener('click', () => lb.remove());
    document.body.appendChild(lb);
}

// --- 計時器 ---

function formatTime(seconds) {
    const m = Math.floor(seconds / 60).toString().padStart(2, '0');
    const s = (seconds % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
}

// 開始計時：5 秒倒數後截起始截圖，再開始計時
async function startExpTimer() {
    if (!captureStream || !captureRegion) { alert('請先授權並框選區域！'); return; }

    // 有勾楓幣時，檢查楓幣右欄是否有預覽截圖（確保框選座標有效）
    if (captureWithMeso) {
        const mesoPreview = document.getElementById('capture-preview-meso');
        const hasPreview  = mesoPreview && mesoPreview.querySelector('img');
        if (!hasPreview) {
            alert('請先對楓幣區域進行截圖測試（點右欄「📷 重新截圖」）');
            return;
        }
    }

    // 清空上次的截圖、解析值、結果
    startCanvas = null; endCanvas = null;
    startCanvasMeso = null; endCanvasMeso = null;
    document.getElementById('ocr-start-img').innerHTML      = '';
    document.getElementById('ocr-end-img').innerHTML        = '';
    document.getElementById('ocr-start-img-meso').innerHTML = '';
    document.getElementById('ocr-end-img-meso').innerHTML   = '';
    document.getElementById('ocr-start-val').value          = '';
    document.getElementById('ocr-end-val').value            = '';
    document.getElementById('ocr-start-val-meso').value     = '';
    document.getElementById('ocr-end-val-meso').value       = '';
    clearExpResult();
    timerAutoStop = false;
    timerSeconds  = 0;                  // 清掉上一次的秒數
    timedMinutes  = selectedMinutes;
    timerCountingDown = true;
    const runId   = ++timerRunId;
    updateOcrBtnState();

    document.getElementById('btn-start-timer').disabled = true;
    document.getElementById('btn-stop-timer').disabled  = false;

    // 5 秒倒數
    let countdown = 5;
    document.getElementById('timer-status').innerText = '準備中，請切換到遊戲視窗...';
    document.getElementById('timer-display').style.color = '#ff9f43';

    countdownInterval = setInterval(async () => {
        document.getElementById('timer-display').innerText = `${countdown}`;
        countdown--;
        if (countdown < 0) {
            clearInterval(countdownInterval);

            // 截起始截圖（經驗）
            const expShot = await captureRegionToCanvas(captureRegion);
            if (runId !== timerRunId) return; // 截圖期間按了停止（取消），不再開始計時
            startCanvas = expShot;
            showCanvasInEl(startCanvas, 'ocr-start-img');

            // 有勾楓幣時同時截楓幣起始截圖
            if (captureWithMeso && captureRegionMeso) {
                const mesoShot = await captureRegionToCanvas(captureRegionMeso);
                if (runId !== timerRunId) return; // 同上
                startCanvasMeso = mesoShot;
                showCanvasInEl(startCanvasMeso, 'ocr-start-img-meso');
            }

            updateOcrBtnState();
            document.getElementById('timer-display').style.color = '#64b5f6';
            document.getElementById('timer-status').innerText = '計時中...';
            timerSeconds = 0;
            timerCountingDown = false;

            // 使用 Web Worker 計時，不受瀏覽器背景節流影響
            if (timerWorker) timerWorker.terminate();
            timerWorker = new Worker('timer-worker.js');
            timerWorker.postMessage({ type: 'start', targetMinutes: timedMinutes });
            timerWorker.onmessage = async (e) => {
                const { type, seconds } = e.data;
                if (type === 'tick') {
                    timerSeconds = seconds;
                    document.getElementById('timer-display').innerText = formatTime(timerSeconds);
                }
                if (type === 'done') {
                    // 時間到自動停止並截圖
                    timerSeconds  = seconds;
                    timerAutoStop = true;
                    await stopExpTimer(true);
                }
            };
        }
    }, 1000);
}

// 取消倒數：回到尚未開始的狀態
function cancelExpCountdown() {
    timerRunId++; // 讓還在等待的起始截圖作廢
    timerCountingDown = false;
    startCanvas = null; startCanvasMeso = null;
    document.getElementById('ocr-start-img').innerHTML      = '';
    document.getElementById('ocr-start-img-meso').innerHTML = '';
    document.getElementById('timer-display').innerText      = '00:00';
    document.getElementById('timer-display').style.color    = '#64b5f6';
    document.getElementById('timer-status').innerText       = '已取消';
    document.getElementById('btn-start-timer').disabled     = false;
    document.getElementById('btn-stop-timer').disabled      = true;
    updateOcrBtnState();
}

// 停止計時並截結束截圖
// isAuto = true：時間到自動停止（自動解析）；false：手動停止（不自動解析）
async function stopExpTimer(isAuto = false) {
    clearInterval(countdownInterval);
    // 倒數中按停止 = 取消：還沒開始計時，不截結束截圖
    if (timerCountingDown) { cancelExpCountdown(); return; }
    // 停止 Web Worker 計時器
    if (timerWorker) {
        timerWorker.terminate();
        timerWorker = null;
    }

    // 截結束截圖（經驗）
    endCanvas = await captureRegionToCanvas(captureRegion);
    showCanvasInEl(endCanvas, 'ocr-end-img');

    // 有勾楓幣時同時截楓幣結束截圖
    if (captureWithMeso && captureRegionMeso) {
        endCanvasMeso = await captureRegionToCanvas(captureRegionMeso);
        showCanvasInEl(endCanvasMeso, 'ocr-end-img-meso');
    }

    updateOcrBtnState();
    document.getElementById('timer-status').innerText    = `已計時 ${formatTime(timerSeconds)}`;
    document.getElementById('btn-start-timer').disabled  = false;
    document.getElementById('btn-stop-timer').disabled   = true;

    // 時間到自動停止才自動解析；手動停止不自動解析
    if (isAuto) {
        await parseScreenshots();
    }
}

// 清空並隱藏「基礎值」（除掉加成後的數值）
function resetExpBase() {
    ['total', 'per10', 'per30'].forEach(key => {
        const row = document.getElementById(`exp-${key}-base-row`);
        const val = document.getElementById(`exp-${key}-base`);
        if (row) row.style.display = 'none';
        if (val) val.innerText = '—';
    });
}

// 清空結果（開始新的計時，或測量器的數值不完整時），避免儲存紀錄時存到上一次的數值
function clearExpResult() {
    lastExpResult = null;
    ['exp-total','exp-per10','exp-per30','exp-per8h','exp-per16h','exp-per20h','meso-total','meso-per10','meso-per30'].forEach(id => {
        document.getElementById(id).innerText = '—';
    });
    document.getElementById('exp-total-label').innerText = '總獲得經驗';
    resetExpBase();
    applyMesoEnabledUI(captureWithMeso);
}

// 顯示結果（計時截圖與狩獵測量器共用）
function showExpResult(result) {
    clearExpResult();
    lastExpResult = result;
    const { seconds, exp, meso } = result;
    const show = (id, n) => { document.getElementById(id).innerText = Math.round(n).toLocaleString(); };

    document.getElementById('exp-total-label').innerText = `總獲得經驗（${formatTime(seconds)}）`;
    show('exp-total', exp);
    show('exp-per10', exp / seconds * 600);
    show('exp-per30', exp / seconds * 1800);
    renderExpBase();

    // 楓幣不需加成換算
    if (meso != null) {
        show('meso-total', meso);
        show('meso-per10', meso / seconds * 600);
        show('meso-per30', meso / seconds * 1800);
    }
    applyMesoEnabledUI(captureWithMeso);
}

// 基礎值（除掉加成係數回推底層數值），沒有加成時隱藏
// 加成是相加的：基礎固定為 1，經驗值獲得量加 pct/100，休息獎勵加 1（遊戲的獲得量不含休息獎勵）
function renderExpBase() {
    const rate  = Math.max(0, parseFloat(document.getElementById('exp-rate').value) || 0);
    const bonus = rate / 100 + (document.getElementById('bonus-rest').checked ? 1 : 0);
    // 桑拿（計時選 1 分）不受加成影響，不換算，儲存紀錄也會存原始經驗
    if (!lastExpResult || lastExpResult.sauna || bonus === 0) { resetExpBase(); return; }

    const base = lastExpResult.exp / (1 + bonus);
    const values = { total: base, per10: base / lastExpResult.seconds * 600, per30: base / lastExpResult.seconds * 1800 };
    for (const key in values) {
        document.getElementById(`exp-${key}-base-row`).style.display = 'block';
        document.getElementById(`exp-${key}-base`).innerText = Math.round(values[key]).toLocaleString();
    }
}

// 根據起始/結束經驗值和計時時間計算獲得經驗
// silent = true：靜默模式（自動計算，遇到問題就 return，不跳 alert）
function calculateExpResult(silent = false) {
    const startVal = parseFloat(document.getElementById('ocr-start-val').value) || 0;
    const endVal   = parseFloat(document.getElementById('ocr-end-val').value)   || 0;
    if (endVal <= startVal) { if (!silent) alert('結束數值必須大於起始數值！'); return; }
    if (timerSeconds === 0) { if (!silent) alert('請先完成計時！'); return; }

    showExpNotice(''); // 數值已可計算，清掉先前的提示

    const totalExp = endVal - startVal;

    // 有勾楓幣且兩欄位都有填值才計算（允許 0 或負數，可能沒變或減少）
    let totalMeso = null;
    if (captureWithMeso) {
        const mesoStartStr = document.getElementById('ocr-start-val-meso').value.trim();
        const mesoEndStr   = document.getElementById('ocr-end-val-meso').value.trim();
        if (mesoStartStr !== '' && mesoEndStr !== '') totalMeso = (parseFloat(mesoEndStr) || 0) - (parseFloat(mesoStartStr) || 0);
    }
    showExpResult({ source: 'timer', seconds: timerSeconds, exp: totalExp, meso: totalMeso, sauna: timedMinutes === 1 });

    // 選 1 分計時才額外計算桑拿經驗（8/16/20 小時），看的是開始計時當下選的時間
    // 桑拿固定每分鐘給一次經驗，所以直接用總經驗，不除以秒數
    if (timedMinutes === 1) {
        const perMinute = totalExp;
        document.getElementById('exp-per8h').innerText  = Math.round(perMinute * 60 * 8).toLocaleString();
        document.getElementById('exp-per16h').innerText = Math.round(perMinute * 60 * 16).toLocaleString();
        document.getElementById('exp-per20h').innerText = Math.round(perMinute * 60 * 20).toLocaleString();
    }
}

// ==========================================================================
// 🎯 狩獵測量器：貼上遊戲內建測量器的截圖
// ==========================================================================
// 按「貼上測量器截圖」：從剪貼簿拿圖片
async function pasteMeterFromClipboard() {
    if (meterBusy) return;
    const blob = await readClipboardImage('剪貼簿裡沒有圖片！\n請先按 Win + Shift + S 框選遊戲的狩獵測量器。');
    if (blob) importMeterImage(blob);
}

// Ctrl+V：只在經驗計算分頁、剪貼簿是圖片時處理，貼文字不受影響
function onPasteMeterShortcut(e) {
    if (!document.getElementById('exp-calc').classList.contains('active')) return;
    const file = [...(e.clipboardData?.files || [])].find(f => f.type.startsWith('image/'));
    if (!file) return;
    e.preventDefault();
    importMeterImage(file);
}

async function importMeterImage(blob) {
    if (meterBusy) return;
    const btn = document.getElementById('btn-paste-meter');
    const btnText = btn.innerText;
    meterBusy = true;
    btn.disabled = true;
    btn.innerText = '⏳ 辨識中...';
    showMeterNotice('');
    // 先清空，辨識失敗時才不會留著上一次的數值
    setMeterFields({ seconds: null, exp: null, meso: null });
    clearExpResult();
    document.getElementById('meter-shot').innerHTML = '';
    try {
        const bitmap = await createImageBitmap(blob);
        const canvas = document.createElement('canvas');
        canvas.width  = bitmap.width;
        canvas.height = bitmap.height;
        canvas.getContext('2d').drawImage(bitmap, 0, 0);
        showCanvasInEl(canvas, 'meter-shot'); // 留著截圖，讀錯時可以看著圖手動改
        // 測量器的字很小，放大兩倍比較容易讀對；整個遊戲畫面的大圖就照原圖送
        const data = await requestOcr(canvas.height <= 400 ? resizeCanvas(canvas, canvas.height * 2) : canvas);
        if (typeof data.text !== 'string') throw new Error(data.error || 'no text'); // 服務出錯時沒有 text
        console.log('狩獵測量器辨識結果：', data.text);
        const result = parseMeterText(data.text);
        setMeterFields(result);
        showMeterNotice(result.notice);
        calculateMeterResult();
    } catch (e) {
        console.error("狩獵測量器辨識失敗：", e);
        showMeterNotice(`${getOcrErrorReason(e.message)}，請手動輸入時間和經驗。`);
    } finally {
        meterBusy = false;
        btn.disabled = false; // 桌面版看這個按鈕恢復，知道辨識完了（desktop/Assets/site.js）
        btn.innerText = btnText;
    }
}

// 從測量器的辨識文字取出 { seconds, exp, meso, notice }，沒把握的一律是 null，讓使用者自己填
// 背景是半透明的，地圖上的文字會混進來，標題也常讀錯，所以只看數字的格式，再用「每分鐘 × 時間」核對
function parseMeterText(text) {
    const NUM = '\\d[\\d,]*(?:[億萬]\\s?(?:\\d[\\d,]*)?)*'; // 1億8179萬5519、4393
    let rest = String(text ?? '').normalize('NFKC')
        .replace(/(\d\s?)[亿意](?=\s?\d)/g, '$1億').replace(/(\d\s?)万/g, '$1萬').replace(/(\d)\s(?=[億萬])/g, '$1');
    const toNumber = s => Math.round(parseWanText(s.replace(/\s/g, '')) * 10000);

    const times = [];
    rest = rest.replace(/(\d{1,3})\s?:\s?(\d{2})\s?:\s?(\d{2})/g, (_, h, m, s) => { times.push(h * 3600 + m * 60 + Number(s)); return ' | '; });
    // 每分鐘的數值由上到下固定是：怪物、經驗、楓幣
    const perMin = [];
    rest = rest.replace(new RegExp(`每分.?\\s?(${NUM})`, 'g'), (_, n) => { perMin.push(toNumber(n)); return ' | '; });
    const totals = [...new Set((rest.match(new RegExp(NUM, 'g')) || []).map(toNumber))];

    const empty = { seconds: null, exp: null, meso: null };
    if (perMin.length === 0) return { ...empty, notice: '讀不到「每分鐘」的數值。請先按測量器的「＋」展開再截圖，或手動輸入。' };
    if (perMin.length !== 3) return { ...empty, notice: '截圖讀不完整。請框選整個測量器再截一次，或手動輸入。' };

    // 每分鐘和時間都捨去了小數，總數一定落在這個範圍；剛好只有一個數字符合才採用
    const findTotal = (per, seconds) => {
        const hits = totals.filter(n => n >= per * seconds / 60 && n < (per + 1) * (seconds + 1) / 60);
        return hits.length === 1 ? hits[0] : null;
    };
    const results = [...new Set(times)].filter(s => s > 0).map(seconds => {
        const [kills, exp, meso] = perMin.map(p => findTotal(p, seconds));
        return { seconds, exp, meso, score: [kills, exp, meso].filter(n => n !== null).length };
    }).filter(r => r.score > 0).sort((a, b) => b.score - a.score);

    if (results.length === 0) return { ...empty, notice: '讀到的時間和數值對不起來，請再截一次，或手動輸入。' };
    const { seconds, exp, meso } = results[0];
    const missing = [exp === null && '經驗', meso === null && '楓幣'].filter(Boolean);
    return { seconds, exp, meso, notice: missing.length ? `讀不清楚${missing.join('、')}，請手動輸入。` : '' };
}

// 時、分、秒三格 → 總秒數；沒填的當成 0，分和秒可以超過 59（90 分 = 1 小時 30 分）
function getMeterSeconds() {
    const val = id => Math.max(0, parseInt(document.getElementById(id).value) || 0);
    return val('meter-hour') * 3600 + val('meter-min') * 60 + val('meter-sec');
}

function setMeterFields({ seconds, exp, meso }) {
    // 時間沒讀到時三格都留空
    const time = seconds === null ? ['', '', ''] : [Math.floor(seconds / 3600), Math.floor(seconds % 3600 / 60), seconds % 60];
    ['meter-hour','meter-min','meter-sec'].forEach((id, i) => { document.getElementById(id).value = time[i]; });
    document.getElementById('meter-exp').value  = exp  ?? '';
    document.getElementById('meter-meso').value = meso ?? '';
}

// 用測量器的三格計算；時間或經驗不完整時清掉測量器算出的舊結果（不動計時截圖算出的結果）
function calculateMeterResult() {
    const seconds = getMeterSeconds();
    const exp     = parseFloat(document.getElementById('meter-exp').value);
    const mesoStr = document.getElementById('meter-meso').value.trim();
    if (!seconds || !(exp > 0)) { if (lastExpResult?.source === 'meter') clearExpResult(); return; }
    showExpResult({ source: 'meter', seconds, exp, meso: mesoStr === '' ? null : parseFloat(mesoStr) });
}

// 按鈕下方的提醒，空字串 = 清除
function showMeterNotice(msg) {
    const el = document.getElementById('meter-notice');
    el.innerText = msg ? `⚠️ ${msg}` : '';
    el.style.display = msg ? 'block' : 'none';
}

// ==========================================================================
// 📋 效率紀錄
// ==========================================================================

let expRecords      = [];   // 從雲端載入的所有紀錄
let expRecordSortKey = 'date'; // 目前排序欄位
let expRecordSortAsc = false;  // true = 升序，false = 降序

const expStore = createSharedStore('exp_records', {
    getLocal: () => ({ records: expRecords }),
    setLocal: (d) => { expRecords = d.records || []; renderExpRecords(); },
});

// 初始化：載入效率紀錄並綁定事件
async function initExpRecords() {
    await loadExpRecords();
    document.getElementById('btn-save-exp-record').addEventListener('click', saveExpRecord);
    document.querySelectorAll('.exp-record-th').forEach(th => {
        th.addEventListener('click', () => {
            const key = th.dataset.key;
            if (expRecordSortKey === key) {
                expRecordSortAsc = !expRecordSortAsc;
            } else {
                expRecordSortKey = key;
                expRecordSortAsc = false;
            }
            renderExpRecords();
        });
    });
}

// 從共用雲端載入效率紀錄
async function loadExpRecords() {
    try {
        await expStore.load();
    } catch(e) {
        console.error('效率紀錄載入失敗：', e);
        showToast('⚠️ 效率紀錄載入失敗，請重新整理頁面');
        renderExpRecords();
    }
}

// 儲存一筆效率紀錄到共用雲端
async function saveExpRecord() {
    const kc    = document.getElementById('userKeyCode')?.value.trim();
    if (!kc) { showToast('⚠️ 請先輸入代碼才能儲存！'); return; }

    const level = document.getElementById('record-level').value.trim();
    const job   = document.getElementById('record-job').value.trim();
    const map   = document.getElementById('record-map').value.trim();
    if (!level || !job || !map) { showToast('⚠️ 請填寫等級、職業、地圖！'); return; }

    // 取得計算結果（基礎值）
    const expPer10El = document.getElementById('exp-per10-base');
    const expPer10Base = expPer10El?.innerText?.replace(/,/g, '');
    // 如果沒有加成，直接用 exp-per10 的值
    const expPer10Raw  = document.getElementById('exp-per10')?.innerText?.replace(/,/g, '');
    const expPer10Val  = (expPer10Base && expPer10Base !== '—' && expPer10Base !== '') ? parseInt(expPer10Base) : parseInt(expPer10Raw);

    if (!lastExpResult || !expPer10Val || isNaN(expPer10Val) || expPer10Val <= 0) { showToast('⚠️ 請先完成計算再儲存！'); return; }

    // 楓幣/10分（有楓幣才帶值，否則 null）
    const mesoPer10Val = lastExpResult.meso != null ? Math.round(lastExpResult.meso / lastExpResult.seconds * 600) : null;

    const record = {
        id:        `${kc}_${Date.now()}_${generateId()}`,  // 唯一 id，加亂數避免同時儲存時撞號
        keycode:   kc,
        date:      getTodayStr(),
        level:     parseInt(level),
        job,
        map,
        minutes:   formatTime(lastExpResult.seconds), // 實際計時秒數格式（mm:ss）
        expPer10:  expPer10Val,
        mesoPer10: mesoPer10Val,
    };

    expRecords.unshift(record);
    try {
        await expStore.save();
        renderExpRecords();
        showToast('💾 紀錄已儲存！');
        // 只清空地圖欄位，等級和職業保留
        document.getElementById('record-map').value = '';
    } catch(e) {
        expRecords = expRecords.filter(r => r.id !== record.id);
        showToast('❌ 儲存失敗：' + e.message);
    }
}

// 刪除一筆效率紀錄
async function deleteExpRecord(id) {
    if (!confirm('確定要刪除此筆紀錄嗎？')) return;
    const idx = expRecords.findIndex(r => r.id === id);
    if (idx === -1) return;
    const removed = expRecords.splice(idx, 1)[0];
    try {
        await expStore.save();
        renderExpRecords();
        showToast('🗑 紀錄已刪除');
    } catch(e) {
        expRecords.splice(idx, 0, removed);
        showToast('❌ 刪除失敗：' + e.message);
    }
}

// 渲染效率紀錄表格
function renderExpRecords() {
    const tbody   = document.getElementById('exp-record-tbody');
    const emptyEl = document.getElementById('exp-record-empty');
    if (!tbody) return;

    const kc = document.getElementById('userKeyCode')?.value.trim();

    // 排序
    const sorted = [...expRecords].sort((a, b) => {
        let va = a[expRecordSortKey], vb = b[expRecordSortKey];
        // 數字欄位
        if (['level','expPer10','mesoPer10'].includes(expRecordSortKey)) {
            va = va ?? -Infinity;
            vb = vb ?? -Infinity;
            return expRecordSortAsc ? va - vb : vb - va;
        }
        // 文字欄位
        va = va ?? '';
        vb = vb ?? '';
        return expRecordSortAsc ? String(va).localeCompare(String(vb)) : String(vb).localeCompare(String(va));
    });

    // 更新排序箭頭
    document.querySelectorAll('.sort-icon').forEach(el => {
        const key = el.dataset.key;
        el.innerText = key === expRecordSortKey ? (expRecordSortAsc ? ' ▲' : ' ▼') : '';
    });

    if (sorted.length === 0) {
        tbody.innerHTML = '';
        if (emptyEl) emptyEl.style.display = 'block';
        return;
    }
    if (emptyEl) emptyEl.style.display = 'none';

    tbody.innerHTML = sorted.map(r => {
        const canDelete = kc && r.keycode === kc;
        const mesoStr   = r.mesoPer10 != null ? r.mesoPer10.toLocaleString() : '—';
        return `
            <tr style="border-bottom:1px solid #2a2a2a;">
                <td style="padding:7px 6px;font-size:12px;color:#aaa;white-space:nowrap;">${escapeHtml(r.date)}</td>
                <td style="padding:7px 6px;font-size:12px;color:#e0e0e0;text-align:center;">${escapeHtml(r.level)}</td>
                <td style="padding:7px 6px;font-size:12px;color:#e0e0e0;">${escapeHtml(r.job)}</td>
                <td style="padding:7px 6px;font-size:12px;color:#e0e0e0;">${escapeHtml(r.map)}</td>
                <td style="padding:7px 6px;font-size:12px;color:#aaa;text-align:center;">${escapeHtml(r.minutes)}</td>
                <td style="padding:7px 6px;font-size:12px;color:#64b5f6;text-align:right;white-space:nowrap;">${escapeHtml(r.expPer10.toLocaleString())}</td>
                <td style="padding:7px 6px;font-size:12px;color:#4dae4c;text-align:right;white-space:nowrap;">${escapeHtml(mesoStr)}</td>
                <td style="padding:7px 6px;text-align:center;">
                    ${canDelete ? `<button class="del-btn exp-record-del" data-id="${escapeHtml(r.id)}" style="margin:0;">✕</button>` : ''}
                </td>
            </tr>
        `;
    }).join('');

    tbody.querySelectorAll('.exp-record-del').forEach(btn => {
        btn.addEventListener('click', () => deleteExpRecord(btn.dataset.id));
    });
}


// ==========================================================================
// 🛡️ 分隊出團
// ==========================================================================
let partyPlans = [];
let partySaveTimer = null;
let partyNeedsRender = false; // 有別人的更新，但自己正在打字，等離開輸入框再重繪

const partyStore = createSharedStore('party_plans', {
    getLocal: () => ({ plans: partyPlans }),
    setLocal: (d) => { partyPlans = d.plans || []; refreshPartyPlans(); },
});

// 收到合併後的資料時重繪；正在卡片裡打字就先等等，避免游標跳掉
function refreshPartyPlans() {
    const typing = document.activeElement?.matches?.('#party-plan-list input');
    partyNeedsRender = !!typing;
    if (typing) renderPartySummary();
    else renderPartyPlans();
}

// 從共用雲端載入出團分隊表
async function loadPartyPlans() {
    try {
        await partyStore.load();
    } catch(e) {
        console.error('分隊出團載入失敗：', e);
        showToast('⚠️ 分隊出團載入失敗，請重新整理頁面');
        renderPartyPlans();
    }
}

// 立即儲存到共用雲端
async function savePartyPlansNow() {
    try {
        await partyStore.save();
    } catch(e) {
        console.error('分隊出團儲存失敗：', e);
        showToast('❌ 儲存失敗：' + e.message);
    }
}

// 輸入框變動後 800ms 自動存雲端（避免每個按鍵都打一次）
function triggerPartySave() {
    clearTimeout(partySaveTimer);
    partySaveTimer = setTimeout(savePartyPlansNow, 800);
}

// 把 YYYY-MM-DD 轉成 M/D，留空回傳空字串（由 formatPartyDateTimeLabel 統一處理顯示文字）
function formatPartyDate(dateStr) {
    if (!dateStr) return '';
    const parts = dateStr.split('-');
    if (parts.length !== 3) return dateStr;
    return `${parseInt(parts[1], 10)}/${parseInt(parts[2], 10)}`;
}

// 根據 YYYY-MM-DD 算出星期幾標籤，例如 "(二)"
function getWeekdayLabel(dateStr) {
    if (!dateStr) return '';
    const d = new Date(dateStr + 'T00:00:00');
    if (isNaN(d.getTime())) return '';
    const days = ['日', '一', '二', '三', '四', '五', '六'];
    return `(${days[d.getDay()]})`;
}

// 把 24 小時制的 HH:MM 轉成中文口語格式，例如 "20:30" → "晚上8點30"、"09:00" → "上午9點"
function formatPartyTime(timeStr) {
    if (!timeStr) return '';
    const [hStr, mStr] = timeStr.split(':');
    const h = parseInt(hStr, 10);
    const m = parseInt(mStr, 10);
    if (isNaN(h)) return timeStr;
    let prefix;
    if (h < 6)       prefix = '凌晨';
    else if (h < 12) prefix = '上午';
    else if (h < 13) prefix = '中午';
    else if (h < 18) prefix = '下午';
    else             prefix = '晚上';
    let h12 = h % 12;
    if (h12 === 0) h12 = 12;
    return `${prefix}${h12}點${m > 0 ? m : ''}`;
}

// 組合日期+時間的顯示文字：都沒填顯示「自行協調」一次；只有其中一個沒填，個別標示是哪個
function formatPartyDateTimeLabel(dateStr, timeStr) {
    // 日期沒填就整個顯示「自行協調」（不會有只填時間不填日期的情況，單獨顯示時間也沒意義）
    if (!dateStr) return '自行協調';
    const datePart = `${formatPartyDate(dateStr)} ${getWeekdayLabel(dateStr)}`;
    const timePart = timeStr ? formatPartyTime(timeStr) : '時間自行協調';
    return `${datePart}　${timePart}`;
}

// ----- 新增出團 / 刪除出團 / 卡片欄位更新 -----

function addPartyPlan() {
    if (!isAdmin) return;
    // 新卡片加到最後面（顯示在最下方）
    partyPlans.push({
        id: generateId(),
        date: '',
        time: '',
        summary: '',
        note: '',
        dayMembers: [],
        bosses: [{ id: generateId(), name: '', teams: [] }],
    });
    renderPartyPlans();
    savePartyPlansNow();
}

function deletePartyPlan(planId) {
    if (!isAdmin) return;
    if (!confirm('確定要刪除這筆出團紀錄嗎？')) return;
    partyPlans = partyPlans.filter(p => p.id !== planId);
    renderPartyPlans();
    savePartyPlansNow();
}

// 複製出團卡片：內容照抄到最下方，日期留空；所有 id 都重新產生，修改新卡片不會影響原本那團
function copyPartyPlan(planId) {
    if (!isAdmin) return;
    const src = partyPlans.find(p => p.id === planId);
    if (!src) return;
    const newMembers = list => (list || []).map(m => ({ ...cloneData(m), id: generateId() }));
    const plan = {
        ...cloneData(src),
        id: generateId(),
        date: '',
        dayMembers: newMembers(src.dayMembers),
        bosses: (src.bosses || []).map(b => ({
            ...cloneData(b),
            id: generateId(),
            teams: (b.teams || []).map(t => ({ ...cloneData(t), id: generateId(), members: newMembers(t.members) })),
        })),
    };
    partyPlans.push(plan);
    renderPartyPlans();
    savePartyPlansNow();
    // 捲動到新卡片，方便直接填日期
    document.querySelector(`.party-card[data-plan-id="${CSS.escape(plan.id)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    showToast('📋 已複製到最下方，請填日期');
}

// 上移/下移出團卡片（卡片內容太多、太長時，拖曳把手不好抓，改用按鈕直接交換順序）
function movePartyPlanUp(planId) {
    if (!isAdmin) return;
    const idx = partyPlans.findIndex(p => p.id === planId);
    if (idx <= 0) return;
    [partyPlans[idx - 1], partyPlans[idx]] = [partyPlans[idx], partyPlans[idx - 1]];
    renderPartyPlans();
    savePartyPlansNow();
}

function movePartyPlanDown(planId) {
    if (!isAdmin) return;
    const idx = partyPlans.findIndex(p => p.id === planId);
    if (idx === -1 || idx >= partyPlans.length - 1) return;
    [partyPlans[idx + 1], partyPlans[idx]] = [partyPlans[idx], partyPlans[idx + 1]];
    renderPartyPlans();
    savePartyPlansNow();
}

function updatePartyPlanField(planId, field, value) {
    if (!isAdmin) return;
    const plan = partyPlans.find(p => p.id === planId);
    if (!plan) return;
    plan[field] = value;
    renderPartySummary(); // 即時更新總覽（不重繪整份卡片，避免打字打到一半游標跳掉）
    triggerPartySave();
}

// ----- 當天隊員 -----

function addDayMember(planId) {
    if (!isAdmin) return;
    const plan = partyPlans.find(p => p.id === planId);
    if (!plan) return;
    plan.dayMembers.push({ id: generateId(), name: '', job: '', active: true });
    renderPartyPlans();
    savePartyPlansNow();
}

// 切換「本次參加」勾選：不刪除，只是這次不列入總覽/圖片，下次直接勾回來
function updateDayMemberActive(planId, memberId, active) {
    if (!isAdmin) return;
    const plan = partyPlans.find(p => p.id === planId);
    const m = plan?.dayMembers.find(x => x.id === memberId);
    if (!m) return;
    m.active = active;
    renderPartyPlans();
    savePartyPlansNow();
}

function deleteDayMember(planId, memberId) {
    if (!isAdmin) return;
    const plan = partyPlans.find(p => p.id === planId);
    if (!plan) return;
    plan.dayMembers = plan.dayMembers.filter(m => m.id !== memberId);
    renderPartyPlans();
    savePartyPlansNow();
}

function updateDayMemberField(planId, memberId, field, value) {
    if (!isAdmin) return;
    const plan = partyPlans.find(p => p.id === planId);
    const m = plan?.dayMembers.find(x => x.id === memberId);
    if (!m) return;
    m[field] = value;
    renderPartySummary(); // 當天隊員也會出現在總覽，同步即時更新
    triggerPartySave();
}

// ----- 王段落 -----

function addBoss(planId) {
    if (!isAdmin) return;
    const plan = partyPlans.find(p => p.id === planId);
    if (!plan) return;
    plan.bosses.push({ id: generateId(), name: '', teams: [] });
    renderPartyPlans();
    savePartyPlansNow();
}

function deleteBoss(planId, bossId) {
    if (!isAdmin) return;
    const plan = partyPlans.find(p => p.id === planId);
    if (!plan) return;
    plan.bosses = plan.bosses.filter(b => b.id !== bossId);
    renderPartyPlans();
    savePartyPlansNow();
}

function updateBossName(planId, bossId, value) {
    if (!isAdmin) return;
    const plan = partyPlans.find(p => p.id === planId);
    const boss = plan?.bosses.find(b => b.id === bossId);
    if (!boss) return;
    boss.name = value;
    triggerPartySave();
}

// ----- 王段落底下的隊伍（沒有隊伍＝沿用當天隊員） -----

function addBossTeam(planId, bossId) {
    if (!isAdmin) return;
    const plan = partyPlans.find(p => p.id === planId);
    const boss = plan?.bosses.find(b => b.id === bossId);
    if (!boss) return;
    boss.teams.push({ id: generateId(), members: [] });
    renderPartyPlans();
    savePartyPlansNow();
}

function deleteBossTeam(planId, bossId, teamId) {
    if (!isAdmin) return;
    const plan = partyPlans.find(p => p.id === planId);
    const boss = plan?.bosses.find(b => b.id === bossId);
    if (!boss) return;
    boss.teams = boss.teams.filter(t => t.id !== teamId);
    renderPartyPlans();
    savePartyPlansNow();
}

function addBossTeamMember(planId, bossId, teamId) {
    if (!isAdmin) return;
    const plan = partyPlans.find(p => p.id === planId);
    const boss = plan?.bosses.find(b => b.id === bossId);
    const team = boss?.teams.find(t => t.id === teamId);
    if (!team) return;
    team.members.push({ id: generateId(), name: '', job: '', active: true });
    renderPartyPlans();
    savePartyPlansNow();
}

// 從當天隊員點選加入隊伍（名稱、職業一起帶入）
function pickBossTeamMember(planId, bossId, teamId, dayMemberId) {
    if (!isAdmin) return;
    const plan = partyPlans.find(p => p.id === planId);
    const boss = plan?.bosses.find(b => b.id === bossId);
    const team = boss?.teams.find(t => t.id === teamId);
    const src  = plan?.dayMembers.find(m => m.id === dayMemberId);
    if (!team || !src) return;
    (team.members ||= []).push({ id: generateId(), name: src.name, job: src.job || '', active: true });
    renderPartyPlans();
    savePartyPlansNow();
}

// 這個項目裡還沒分到任何一隊的當天隊員（只算有勾選參加、有填名稱的）
// 逐一配對而不是只看名稱，同一人登記兩個角色時才不會選了一個就全部消失
function getUnassignedDayMembers(plan, boss) {
    const norm = v => (v || '').trim();
    const left = (plan.dayMembers || []).filter(m => m.active !== false && norm(m.name));
    const rest = (boss.teams || []).flatMap(t => t.members || []).filter(tm => {
        const i = left.findIndex(m => norm(m.name) === norm(tm.name) && norm(m.job) === norm(tm.job));
        if (i !== -1) left.splice(i, 1);
        return i === -1;
    });
    // 職業不同的再用名稱配對一次（例如隊伍裡改過職業）
    rest.forEach(tm => {
        const i = left.findIndex(m => norm(m.name) === norm(tm.name));
        if (i !== -1) left.splice(i, 1);
    });
    return left;
}

// 隊伍下方的點選按鈕
function partyPickHtml(plan, boss, team) {
    if (!isAdmin || !(plan.dayMembers || []).some(m => m.active !== false && (m.name || '').trim())) return '';
    const left = getUnassignedDayMembers(plan, boss);
    if (left.length === 0) return '<span class="party-pick-label">當天隊員都已分隊</span>';
    return '<span class="party-pick-label">點選加入：</span>' + left.map(m => `
        <button class="party-pick" data-plan-id="${escapeHtml(plan.id)}" data-boss-id="${escapeHtml(boss.id)}" data-team-id="${escapeHtml(team.id)}" data-member-id="${escapeHtml(m.id)}">${escapeHtml(m.name)}${m.job ? '・' + escapeHtml(m.job) : ''}</button>`).join('');
}

// 打字修改名稱/職業或勾選時，只更新點選按鈕，不重繪卡片（避免游標跳掉）
function refreshPartyPicks() {
    document.querySelectorAll('#party-plan-list .party-pick-list').forEach(el => {
        const plan = partyPlans.find(p => p.id === el.dataset.planId);
        const boss = plan?.bosses.find(b => b.id === el.dataset.bossId);
        const team = boss?.teams.find(t => t.id === el.dataset.teamId);
        if (team) el.innerHTML = partyPickHtml(plan, boss, team);
    });
}

function deleteBossTeamMember(planId, bossId, teamId, memberId) {
    if (!isAdmin) return;
    const plan = partyPlans.find(p => p.id === planId);
    const boss = plan?.bosses.find(b => b.id === bossId);
    const team = boss?.teams.find(t => t.id === teamId);
    if (!team) return;
    team.members = team.members.filter(m => m.id !== memberId);
    renderPartyPlans();
    savePartyPlansNow();
}

function updateBossTeamMemberField(planId, bossId, teamId, memberId, field, value) {
    if (!isAdmin) return;
    const plan = partyPlans.find(p => p.id === planId);
    const boss = plan?.bosses.find(b => b.id === bossId);
    const team = boss?.teams.find(t => t.id === teamId);
    const m = team?.members.find(x => x.id === memberId);
    if (!m) return;
    m[field] = value;
    triggerPartySave();
}

// 切換隊伍隊員的「本次參加」勾選：不刪除，只是這次不列入總覽/圖片
function updateBossTeamMemberActive(planId, bossId, teamId, memberId, active) {
    if (!isAdmin) return;
    const plan = partyPlans.find(p => p.id === planId);
    const boss = plan?.bosses.find(b => b.id === bossId);
    const team = boss?.teams.find(t => t.id === teamId);
    const m = team?.members.find(x => x.id === memberId);
    if (!m) return;
    m.active = active;
    renderPartyPlans();
    savePartyPlansNow();
}

// ----- 渲染 -----

// 把隊員陣列轉成「名稱（職業）、名稱（職業）」的逗號串接文字
function formatPartyMemberList(members) {
    return (members || [])
        .filter(m => m.name && m.active !== false)
        .map(m => m.job ? `${escapeHtml(m.name)}（${escapeHtml(m.job)}）` : escapeHtml(m.name))
        .join('、');
}

// 頁面最上方的總覽清單（自動彙整，不可直接編輯）；沒有任何出團時整塊隱藏
function renderPartySummary() {
    const el = document.getElementById('party-plan-summary');
    if (!el) return;
    if (partyPlans.length === 0) { el.innerHTML = ''; el.style.display = 'none'; return; }
    el.style.display = 'block';
    el.innerHTML = partyPlans.map(plan => {
        const dateTimeLabel = escapeHtml(formatPartyDateTimeLabel(plan.date, plan.time));
        const summary        = escapeHtml(plan.summary || '');
        const memberList     = formatPartyMemberList(plan.dayMembers);
        const memberLine     = memberList ? `<div class="party-summary-members">👥 當天隊員：${memberList}</div>` : '';
        return `<div class="party-summary-item"><div class="party-summary-row">📅 ${dateTimeLabel}　${summary}</div>${memberLine}</div>`;
    }).join('');
}

// 一列隊員（名稱+職業+刪除），day = 當天隊員，team = 王段落底下的隊伍隊員
// 隊員表格上方的「名稱／職業」標題列（跟團隊分紅隊員表格同樣的兩欄並排樣式）
function partyMemberHeaderRowHtml() {
    return `
        <div class="party-member-header-row">
            <div class="party-member-header-col"><span class="chk-spacer"></span><span class="lbl-name">名稱</span><span class="lbl-job">職業</span></div>
            <div class="party-member-header-col party-member-header-col-2"><span class="chk-spacer"></span><span class="lbl-name">名稱</span><span class="lbl-job">職業</span></div>
        </div>`;
}

function dayMemberRowHtml(planId, m) {
    const isActive = m.active !== false;
    return `
        <div class="party-member-cell ${isActive ? '' : 'party-member-inactive'}">
            <input type="checkbox" class="party-daymember-active" data-plan-id="${escapeHtml(planId)}" data-member-id="${escapeHtml(m.id)}" ${isActive ? 'checked' : ''} title="本次參加">
            <input type="text" class="cloud-input party-daymember-name" data-plan-id="${escapeHtml(planId)}" data-member-id="${escapeHtml(m.id)}" value="${escapeHtml(m.name || '')}">
            <input type="text" class="cloud-input party-daymember-job" data-plan-id="${escapeHtml(planId)}" data-member-id="${escapeHtml(m.id)}" value="${escapeHtml(m.job || '')}">
            <button class="del-btn party-del-daymember" data-plan-id="${escapeHtml(planId)}" data-member-id="${escapeHtml(m.id)}">✕</button>
        </div>`;
}

function teamMemberRowHtml(planId, bossId, teamId, m) {
    const isActive = m.active !== false;
    return `
        <div class="party-member-cell ${isActive ? '' : 'party-member-inactive'}">
            <input type="checkbox" class="party-team-member-active" data-plan-id="${escapeHtml(planId)}" data-boss-id="${escapeHtml(bossId)}" data-team-id="${escapeHtml(teamId)}" data-member-id="${escapeHtml(m.id)}" ${isActive ? 'checked' : ''} title="本次參加">
            <input type="text" class="cloud-input party-team-member-name" data-plan-id="${escapeHtml(planId)}" data-boss-id="${escapeHtml(bossId)}" data-team-id="${escapeHtml(teamId)}" data-member-id="${escapeHtml(m.id)}" value="${escapeHtml(m.name || '')}">
            <input type="text" class="cloud-input party-team-member-job" data-plan-id="${escapeHtml(planId)}" data-boss-id="${escapeHtml(bossId)}" data-team-id="${escapeHtml(teamId)}" data-member-id="${escapeHtml(m.id)}" value="${escapeHtml(m.job || '')}">
            <button class="del-btn party-del-team-member" data-plan-id="${escapeHtml(planId)}" data-boss-id="${escapeHtml(bossId)}" data-team-id="${escapeHtml(teamId)}" data-member-id="${escapeHtml(m.id)}">✕</button>
        </div>`;
}

// 一個項目段落（原本叫「王段落」，因為不一定是打王，改稱「項目」）：
// 沒有自訂隊伍時顯示「（沿用當天隊員）」，有的話顯示隊伍1/2...
function bossSegmentHtml(plan, boss) {
    const teams = boss.teams || [];
    let bodyHtml;
    if (teams.length === 0) {
        bodyHtml = `<div class="party-boss-inherit">（沿用當天隊員）</div>`;
    } else {
        bodyHtml = teams.map((team, tIdx) => {
            const membersHtml = (team.members || []).map(m => teamMemberRowHtml(plan.id, boss.id, team.id, m)).join('');
            return `
                <div class="party-team" data-team-id="${escapeHtml(team.id)}">
                    <div class="party-team-header">
                        <span>隊伍 ${tIdx + 1}</span>
                        <button class="del-btn party-del-team" data-plan-id="${escapeHtml(plan.id)}" data-boss-id="${escapeHtml(boss.id)}" data-team-id="${escapeHtml(team.id)}">✕</button>
                    </div>
                    ${partyMemberHeaderRowHtml()}
                    <div class="party-member-grid">${membersHtml}</div>
                    <div class="party-pick-list" data-plan-id="${escapeHtml(plan.id)}" data-boss-id="${escapeHtml(boss.id)}" data-team-id="${escapeHtml(team.id)}">${partyPickHtml(plan, boss, team)}</div>
                    <button class="calc-btn btn-green party-add-team-member" data-plan-id="${escapeHtml(plan.id)}" data-boss-id="${escapeHtml(boss.id)}" data-team-id="${escapeHtml(team.id)}" style="width:auto;padding:5px 12px;margin:8px 0 0;font-size:12px;">+ 新增隊員</button>
                </div>`;
        }).join('');
    }
    return `
        <div class="party-boss" data-plan-id="${escapeHtml(plan.id)}" data-boss-id="${escapeHtml(boss.id)}">
            <div class="party-boss-header">
                <span class="party-drag-handle" draggable="${isAdmin}">☰</span>
                <div class="party-boss-name-wrap">
                    <div class="party-field-label">項目名稱</div>
                    <input type="text" class="cloud-input party-boss-name" data-plan-id="${escapeHtml(plan.id)}" data-boss-id="${escapeHtml(boss.id)}" value="${escapeHtml(boss.name || '')}" placeholder="輸入項目名稱...">
                </div>
                <button class="del-btn party-del-boss" data-plan-id="${escapeHtml(plan.id)}" data-boss-id="${escapeHtml(boss.id)}">✕</button>
            </div>
            <div class="party-boss-body">
                ${bodyHtml}
                <button class="calc-btn btn-blue party-add-team" data-plan-id="${escapeHtml(plan.id)}" data-boss-id="${escapeHtml(boss.id)}" style="width:auto;padding:5px 12px;margin:8px 0 0;font-size:12px;">+ 新增隊伍</button>
            </div>
        </div>`;
}

// 渲染整個分隊出團清單（總覽 + 卡片）
function renderPartyPlans() {
    renderPartySummary();

    const listEl  = document.getElementById('party-plan-list');
    const emptyEl = document.getElementById('party-plan-empty');
    const addBtn  = document.getElementById('btn-add-party-plan');
    if (!listEl) return;

    if (addBtn) addBtn.style.display = isAdmin ? 'inline-flex' : 'none';

    if (partyPlans.length === 0) {
        listEl.innerHTML = '';
        if (emptyEl) emptyEl.style.display = 'block';
        return;
    }
    if (emptyEl) emptyEl.style.display = 'none';

    listEl.innerHTML = partyPlans.map((plan, idx) => {
        const dayMembersHtml = (plan.dayMembers || []).map(m => dayMemberRowHtml(plan.id, m)).join('');
        const bossesHtml     = (plan.bosses || []).map(boss => bossSegmentHtml(plan, boss)).join('');
        const isFirst = idx === 0;
        const isLast  = idx === partyPlans.length - 1;

        return `
            <div class="party-card ${isAdmin ? '' : 'party-readonly'}" data-plan-id="${escapeHtml(plan.id)}">
                <div class="party-card-header">
                    <span class="party-drag-handle" draggable="${isAdmin}">☰</span>
                    <div class="party-move-btns">
                        <button class="party-move-btn party-move-up" data-plan-id="${escapeHtml(plan.id)}" ${isFirst ? 'disabled' : ''}>▲</button>
                        <button class="party-move-btn party-move-down" data-plan-id="${escapeHtml(plan.id)}" ${isLast ? 'disabled' : ''}>▼</button>
                    </div>
                    <input type="date" class="cloud-input party-date" data-plan-id="${escapeHtml(plan.id)}" value="${escapeHtml(plan.date || '')}">
                    <input type="time" class="cloud-input party-time" data-plan-id="${escapeHtml(plan.id)}" value="${escapeHtml(plan.time || '')}">
                    <input type="text" class="cloud-input party-summary" data-plan-id="${escapeHtml(plan.id)}" value="${escapeHtml(plan.summary || '')}" placeholder="摘要...">
                    <button class="calc-btn btn-blue party-copy-plan" data-plan-id="${escapeHtml(plan.id)}" title="複製此團到最下方（日期留空）" style="width:auto;padding:5px 12px;margin:0;font-size:12px;white-space:nowrap;">複製此團</button>
                    <button class="del-btn party-del-plan" data-plan-id="${escapeHtml(plan.id)}">✕</button>
                </div>
                <input type="text" class="cloud-input party-note" data-plan-id="${escapeHtml(plan.id)}" value="${escapeHtml(plan.note || '')}" placeholder="備註（選填）...">
                <div class="party-daymembers">
                    <div class="party-section-label">👥 當天隊員</div>
                    ${partyMemberHeaderRowHtml()}
                    <div class="party-member-grid">${dayMembersHtml}</div>
                    <button class="calc-btn btn-green party-add-daymember" data-plan-id="${escapeHtml(plan.id)}" style="width:auto;padding:5px 12px;margin:8px 0 0;font-size:12px;">+ 新增隊員</button>
                </div>
                <div class="party-bosses" data-plan-id="${escapeHtml(plan.id)}">${bossesHtml}</div>
                <button class="calc-btn btn-purple party-add-boss" data-plan-id="${escapeHtml(plan.id)}" style="width:auto;padding:6px 14px;margin:10px 0 0;font-size:13px;">+ 新增項目</button>
            </div>`;
    }).join('');
}

// 事件代理：input（文字變動）
function onPartyPlanListInput(e) {
    if (!isAdmin) return;
    const t = e.target;
    if (t.classList.contains('party-date'))    updatePartyPlanField(t.dataset.planId, 'date', t.value);
    if (t.classList.contains('party-time'))    updatePartyPlanField(t.dataset.planId, 'time', t.value);
    if (t.classList.contains('party-summary')) updatePartyPlanField(t.dataset.planId, 'summary', t.value);
    if (t.classList.contains('party-note'))    updatePartyPlanField(t.dataset.planId, 'note', t.value);
    if (t.classList.contains('party-daymember-name')) updateDayMemberField(t.dataset.planId, t.dataset.memberId, 'name', t.value);
    if (t.classList.contains('party-daymember-job'))  updateDayMemberField(t.dataset.planId, t.dataset.memberId, 'job', t.value);
    if (t.classList.contains('party-boss-name'))      updateBossName(t.dataset.planId, t.dataset.bossId, t.value);
    if (t.classList.contains('party-team-member-name')) updateBossTeamMemberField(t.dataset.planId, t.dataset.bossId, t.dataset.teamId, t.dataset.memberId, 'name', t.value);
    if (t.classList.contains('party-team-member-job'))  updateBossTeamMemberField(t.dataset.planId, t.dataset.bossId, t.dataset.teamId, t.dataset.memberId, 'job', t.value);
    if (t.classList.contains('party-daymember-active'))     updateDayMemberActive(t.dataset.planId, t.dataset.memberId, t.checked);
    if (t.classList.contains('party-team-member-active'))   updateBossTeamMemberActive(t.dataset.planId, t.dataset.bossId, t.dataset.teamId, t.dataset.memberId, t.checked);
    refreshPartyPicks();
}

// 事件代理：click（新增/刪除按鈕）
function onPartyPlanListClick(e) {
    const t = e.target;
    if (t.classList.contains('party-del-plan'))        deletePartyPlan(t.dataset.planId);
    if (t.classList.contains('party-copy-plan'))       copyPartyPlan(t.dataset.planId);
    if (t.classList.contains('party-move-up'))          movePartyPlanUp(t.dataset.planId);
    if (t.classList.contains('party-move-down'))        movePartyPlanDown(t.dataset.planId);
    if (t.classList.contains('party-add-daymember'))    addDayMember(t.dataset.planId);
    if (t.classList.contains('party-del-daymember'))    deleteDayMember(t.dataset.planId, t.dataset.memberId);
    if (t.classList.contains('party-add-boss'))         addBoss(t.dataset.planId);
    if (t.classList.contains('party-del-boss'))         deleteBoss(t.dataset.planId, t.dataset.bossId);
    if (t.classList.contains('party-add-team'))         addBossTeam(t.dataset.planId, t.dataset.bossId);
    if (t.classList.contains('party-del-team'))         deleteBossTeam(t.dataset.planId, t.dataset.bossId, t.dataset.teamId);
    if (t.classList.contains('party-add-team-member'))  addBossTeamMember(t.dataset.planId, t.dataset.bossId, t.dataset.teamId);
    if (t.classList.contains('party-pick'))             pickBossTeamMember(t.dataset.planId, t.dataset.bossId, t.dataset.teamId, t.dataset.memberId);
    if (t.classList.contains('party-del-team-member'))  deleteBossTeamMember(t.dataset.planId, t.dataset.bossId, t.dataset.teamId, t.dataset.memberId);
}

// 拖曳排序：出團卡片彼此之間（調整 partyPlans 陣列順序）
let partyDragPlanId = null;
function onPartyCardDragStart(e) {
    const card = e.target.closest('.party-card');
    if (!card || !isAdmin) return;
    partyDragPlanId = card.dataset.planId;
    card.classList.add('dragging');
}
function onPartyCardDragEnd(e) {
    const card = e.target.closest('.party-card');
    if (card) card.classList.remove('dragging');
}
function onPartyCardDragOver(e) {
    if (!isAdmin) return;
    const card = e.target.closest('.party-card');
    if (!card) return;
    e.preventDefault();
}
function onPartyCardDrop(e) {
    if (!isAdmin) return;
    const card = e.target.closest('.party-card');
    if (!card || !partyDragPlanId) return;
    e.preventDefault();
    const dropPlanId = card.dataset.planId;
    if (dropPlanId === partyDragPlanId) return;
    const fromIdx = partyPlans.findIndex(p => p.id === partyDragPlanId);
    const toIdx   = partyPlans.findIndex(p => p.id === dropPlanId);
    if (fromIdx === -1 || toIdx === -1) return;
    const moved = partyPlans.splice(fromIdx, 1)[0];
    partyPlans.splice(toIdx, 0, moved);
    partyDragPlanId = null;
    renderPartyPlans();
    savePartyPlansNow();
}

// 拖曳排序：同一張卡片內的「王段落」順序
let partyDragBossInfo = null; // { planId, bossId }
function onPartyBossDragStart(e) {
    const seg = e.target.closest('.party-boss');
    if (!seg || !isAdmin) return;
    partyDragBossInfo = { planId: seg.dataset.planId, bossId: seg.dataset.bossId };
    seg.classList.add('dragging');
    e.stopPropagation();
}
function onPartyBossDragEnd(e) {
    const seg = e.target.closest('.party-boss');
    if (seg) seg.classList.remove('dragging');
}
function onPartyBossDragOver(e) {
    if (!isAdmin) return;
    const seg = e.target.closest('.party-boss');
    if (!seg) return;
    e.preventDefault();
    e.stopPropagation();
}
function onPartyBossDrop(e) {
    if (!isAdmin || !partyDragBossInfo) return;
    const seg = e.target.closest('.party-boss');
    if (!seg) return;
    e.preventDefault();
    e.stopPropagation();
    const dropPlanId = seg.dataset.planId;
    const dropBossId = seg.dataset.bossId;
    if (dropPlanId !== partyDragBossInfo.planId || dropBossId === partyDragBossInfo.bossId) { partyDragBossInfo = null; return; }
    const plan = partyPlans.find(p => p.id === dropPlanId);
    if (!plan) { partyDragBossInfo = null; return; }
    const fromIdx = plan.bosses.findIndex(b => b.id === partyDragBossInfo.bossId);
    const toIdx   = plan.bosses.findIndex(b => b.id === dropBossId);
    if (fromIdx === -1 || toIdx === -1) { partyDragBossInfo = null; return; }
    const moved = plan.bosses.splice(fromIdx, 1)[0];
    plan.bosses.splice(toIdx, 0, moved);
    partyDragBossInfo = null;
    renderPartyPlans();
    savePartyPlansNow();
}

// 建立「圖片輸出專用」的乾淨排版 HTML（不含輸入框外觀、不含任何按鈕）
// 沿用當天隊員的項目不重複列印隊員名單，只印提示文字；有自訂隊伍的項目才印隊伍+完整名單
// 文字全部自然換行，不做省略號截斷
function buildPartyImageHtml() {
    const summaryRows = partyPlans.map(plan => {
        const dateTimeLabel = escapeHtml(formatPartyDateTimeLabel(plan.date, plan.time));
        const summary        = escapeHtml(plan.summary || '');
        const memberList     = formatPartyMemberList(plan.dayMembers);
        const memberLine     = memberList ? `<div class="party-img-summary-members">👥 當天隊員：${memberList}</div>` : '';
        return `<div class="party-img-summary-item"><div>📅 ${dateTimeLabel}　${summary}</div>${memberLine}</div>`;
    }).join('');

    const cardsHtml = partyPlans.map(plan => {
        const dateTimeLabel = escapeHtml(formatPartyDateTimeLabel(plan.date, plan.time));
        const summary        = escapeHtml(plan.summary || '');
        const note           = plan.note ? `<div class="party-img-note">📋 ${escapeHtml(plan.note)}</div>` : '';
        const dayList        = formatPartyMemberList(plan.dayMembers);
        const dayLine         = dayList ? `<div class="party-img-daymembers">👥 當天隊員：${dayList}</div>` : '';

        const itemsHtml = (plan.bosses || []).map(boss => {
            const name  = escapeHtml(boss.name || '（未命名項目）');
            const teams = boss.teams || [];
            let body;
            if (teams.length === 0) {
                body = `<div class="party-img-inherit">（沿用當天隊員）</div>`;
            } else {
                body = teams.map((team, i) => {
                    const list = formatPartyMemberList(team.members);
                    return `<div class="party-img-team">隊伍${i + 1}：${list || '（無隊員）'}</div>`;
                }).join('');
            }
            return `<div><div class="party-img-item-name">📌 ${name}</div>${body}</div>`;
        }).join('');

        return `
            <div class="party-img-card">
                <div class="party-img-header">📅 ${dateTimeLabel}　${summary}</div>
                ${note}
                ${dayLine}
                <div class="party-img-items">${itemsHtml}</div>
            </div>`;
    }).join('');

    return `<div class="party-img-summary-box">${summaryRows}</div><div class="party-img-cards">${cardsHtml}</div>`;
}

// 把 HTML 排版成圖片複製到剪貼簿（分隊出團、物品結算、合併付款共用）
// width：圖片寬度（px），不同內容用不同寬度避免太空
let copyingImage = false; // 共用同一個渲染容器，一次只能產生一張
async function copyHtmlAsImage(html, btn, width = 860) {
    if (copyingImage) return;
    if (typeof html2canvas === 'undefined') { showToast('❌ 圖片功能載入失敗，請重新整理頁面'); return; }
    const renderEl = document.getElementById('party-plan-image-render');
    if (!renderEl) { showToast('❌ 圖片產生失敗：找不到渲染容器'); return; }

    copyingImage = true;
    const originalText = btn ? btn.innerText : '';
    if (btn) { btn.disabled = true; btn.innerText = '產生中...'; }
    renderEl.style.width = `${width}px`;
    renderEl.innerHTML   = html;

    try {
        const canvas = await html2canvas(renderEl, { backgroundColor: '#121212', scale: 2 });
        const blob   = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        try {
            await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
            showToast('✅ 圖片已複製到剪貼簿！');
        } catch(e) {
            showToast('⚠️ 複製失敗，你的瀏覽器可能不支援此功能');
        }
    } catch(e) {
        showToast('❌ 圖片產生失敗：' + e.message);
    } finally {
        if (btn) { btn.disabled = false; btn.innerText = originalText; }
        renderEl.innerHTML = '';
        copyingImage = false;
    }
}

// 把總覽清單 + 所有出團卡片，用乾淨的公告排版合成一張圖片，複製到剪貼簿
async function copyPartyPlanImage() {
    if (partyPlans.length === 0) { showToast('⚠️ 尚無出團紀錄可複製！'); return; }
    await copyHtmlAsImage(buildPartyImageHtml(), document.getElementById('btn-copy-party-image'));
}

// ==========================================================================
// ⚖️ 比值計算
// ==========================================================================
let ratioCoinItems = [];   // 傳說硬幣品項（全隊共用雲端）：[{ id, name, coins }]，陣列順序＝畫面順序
let ratioPrices    = {};   // 填的價格：{ 品項id: 價格字串 }。只存在目前頁面記憶體，不存本機也不存雲端，重新整理就清空
let ratioEditingId = null; // 視窗目前編輯中的品項 id（null = 新增）
let ratioDragId    = null; // 目前拖曳中的品項 id

// 欄位限制：品項名稱最多 12 字、硬幣數最多 3 位整數、拍賣價整數最多 6 位（小數最多 2 位）
const RATIO_NAME_MAX  = 12;
const RATIO_COINS_MAX = 999;

const ratioStore = createSharedStore('ratio_items', {
    getLocal: () => ({ coinItems: ratioCoinItems }),
    setLocal: (d) => { ratioCoinItems = d.coinItems || []; renderRatioCoins(); },
});

// 從共用雲端載入品項清單
async function loadRatioItems() {
    try {
        await ratioStore.load();
    } catch(e) {
        console.error('比值計算品項載入失敗：', e);
        showToast('⚠️ 比值計算品項載入失敗，請重新整理頁面');
        renderRatioCoins();
    }
}

// 儲存品項清單到共用雲端（只改 coinItems，之後新增其他分類欄位不會互相覆蓋）
async function saveRatioItems() {
    try {
        await ratioStore.save();
    } catch(e) {
        console.error('比值計算品項儲存失敗：', e);
        showToast('❌ 儲存失敗：' + e.message);
    }
}

// 拍賣價輸入過濾：只留數字與一個小數點，整數最多 6 位、小數最多 2 位
function sanitizeRatioPrice(raw) {
    const v = String(raw).replace(/[^\d.]/g, '');
    const dot = v.indexOf('.');
    if (dot === -1) return v.slice(0, 6);
    const intPart = v.slice(0, dot).slice(0, 6);
    const decPart = v.slice(dot + 1).replace(/\./g, '').slice(0, 2);
    return intPart + '.' + decPart;
}

// 渲染傳說硬幣格子（一排兩個品項；管理員多 ☰ 拖曳把手與 ✏️ ✕ 按鈕）
function renderRatioCoins() {
    const grid = document.getElementById('ratio-coin-grid');
    if (!grid) return;
    const addBtn  = document.getElementById('btn-add-ratio-coin');
    const emptyEl = document.getElementById('ratio-coin-empty');
    if (addBtn)  addBtn.style.display  = isAdmin ? 'inline-flex' : 'none';
    if (emptyEl) emptyEl.style.display = ratioCoinItems.length === 0 ? 'block' : 'none';
    grid.classList.toggle('is-admin', !!isAdmin);

    grid.innerHTML = ratioCoinItems.map(item => {
        const price  = escapeHtml(ratioPrices[item.id] ?? '');
        const name   = escapeHtml(item.name);
        const handle = isAdmin ? '<span class="ratio-drag-handle" draggable="true">☰</span>' : '';
        const actions = isAdmin ? `
            <div class="ratio-actions">
                <button class="ratio-edit-btn" data-id="${escapeHtml(item.id)}">✏️</button>
                <button class="del-btn ratio-del-btn" data-id="${escapeHtml(item.id)}">✕</button>
            </div>` : '';
        return `
            <div id="ratio-row-${escapeHtml(item.id)}" class="ratio-cell" data-id="${escapeHtml(item.id)}">
                ${handle}
                <div class="ratio-name" title="${name}">${name}</div>
                <div class="ratio-coins">🪙${escapeHtml(item.coins)}</div>
                <input type="text" inputmode="decimal" class="cloud-input ratio-price" data-id="${escapeHtml(item.id)}" value="${price}" placeholder="拍賣價(萬)" maxlength="9">
                <div class="ratio-result" id="ratio-result-${escapeHtml(item.id)}">—</div>
                ${actions}
            </div>`;
    }).join('');
    updateRatioResults();
}

// 重算每格「1硬幣 = 幾萬」，並標出最高的（至少兩個品項有填價格才標，只有一個沒有比較意義）
function updateRatioResults() {
    const values = {};
    ratioCoinItems.forEach(item => {
        const price = parseFloat(ratioPrices[item.id]);
        const coins = Number(item.coins);
        if (Number.isFinite(price) && price > 0 && coins > 0) values[item.id] = price / coins;
    });
    const ids = Object.keys(values);
    const max = ids.length >= 2 ? Math.max(...ids.map(id => values[id])) : null;
    ratioCoinItems.forEach(item => {
        const resEl  = document.getElementById(`ratio-result-${item.id}`);
        const cellEl = document.getElementById(`ratio-row-${item.id}`);
        const v = values[item.id];
        if (resEl) resEl.innerText = v === undefined ? '—' : '= ' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        if (cellEl) cellEl.classList.toggle('ratio-best', max !== null && v === max);
    });
}

// 拍賣價輸入：過濾字數後只更新記憶體與該格結果，不重繪整個畫面（避免打字打到一半失去焦點）
function onRatioGridInput(e) {
    const t = e.target;
    if (!t.classList.contains('ratio-price')) return;
    const clean = sanitizeRatioPrice(t.value);
    if (clean !== t.value) t.value = clean;
    ratioPrices[t.dataset.id] = clean;
    updateRatioResults();
}

function onRatioGridClick(e) {
    const t = e.target;
    if (t.classList.contains('ratio-edit-btn')) openRatioModal(t.dataset.id);
    if (t.classList.contains('ratio-del-btn'))  deleteRatioItem(t.dataset.id);
}

// ----- 拖曳排序（只有 ☰ 把手可以拖，管理員限定，順序存全隊共用雲端） -----
function clearRatioDragOver() {
    document.querySelectorAll('.ratio-cell.drag-over').forEach(el => el.classList.remove('drag-over'));
}

function onRatioDragStart(e) {
    if (!isAdmin || !e.target.classList.contains('ratio-drag-handle')) return;
    const cell = e.target.closest('.ratio-cell');
    if (!cell) return;
    ratioDragId = cell.dataset.id;
    cell.classList.add('dragging');
    if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', ratioDragId); // Firefox 需要有資料才會開始拖曳
        e.dataTransfer.setDragImage(cell, 10, 10);
    }
}

function onRatioDragOver(e) {
    if (!isAdmin || ratioDragId === null) return;
    const cell = e.target.closest('.ratio-cell');
    if (!cell) return;
    e.preventDefault();
    clearRatioDragOver();
    if (cell.dataset.id !== ratioDragId) cell.classList.add('drag-over');
}

async function onRatioDrop(e) {
    if (!isAdmin || ratioDragId === null) return;
    const cell = e.target.closest('.ratio-cell');
    if (!cell) return;
    e.preventDefault();
    const dropId = cell.dataset.id;
    const dragId = ratioDragId;
    ratioDragId = null;
    clearRatioDragOver();
    if (dropId === dragId) return;
    const fromIdx = ratioCoinItems.findIndex(i => i.id === dragId);
    const toIdx   = ratioCoinItems.findIndex(i => i.id === dropId);
    if (fromIdx === -1 || toIdx === -1) return;
    const moved = ratioCoinItems.splice(fromIdx, 1)[0];
    ratioCoinItems.splice(toIdx, 0, moved);
    renderRatioCoins();
    await saveRatioItems();
}

function onRatioDragEnd() {
    ratioDragId = null;
    clearRatioDragOver();
    document.querySelectorAll('.ratio-cell.dragging').forEach(el => el.classList.remove('dragging'));
}

// ----- 新增/修改視窗 -----
// 開啟新增/修改視窗（itemId 為 null = 新增）
function openRatioModal(itemId = null) {
    if (!isAdmin) return;
    ratioEditingId = itemId;
    const item = itemId ? ratioCoinItems.find(i => i.id === itemId) : null;
    document.getElementById('ratio-modal-title').innerText = item ? '修改品項' : '新增品項';
    document.getElementById('ratio-modal-name').value  = item ? item.name  : '';
    document.getElementById('ratio-modal-coins').value = item ? item.coins : '';
    document.getElementById('modal-ratio-item').classList.add('active');
    document.getElementById('ratio-modal-name').focus();
}

function closeRatioModal() {
    document.getElementById('modal-ratio-item').classList.remove('active');
    ratioEditingId = null;
}

async function saveRatioModal() {
    if (!isAdmin) return;
    const name  = document.getElementById('ratio-modal-name').value.trim();
    const coins = parseInt(document.getElementById('ratio-modal-coins').value, 10);
    if (!name) { alert('請輸入品項名稱！'); return; }
    if (name.length > RATIO_NAME_MAX) { alert(`品項名稱最多 ${RATIO_NAME_MAX} 個字！`); return; }
    if (!Number.isInteger(coins) || coins < 1 || coins > RATIO_COINS_MAX) { alert(`硬幣數必須是 1～${RATIO_COINS_MAX} 的整數！`); return; }
    if (ratioEditingId) {
        const item = ratioCoinItems.find(i => i.id === ratioEditingId);
        if (item) { item.name = name; item.coins = coins; }
    } else {
        ratioCoinItems.push({ id: generateId(), name, coins });
    }
    closeRatioModal();
    renderRatioCoins();
    await saveRatioItems();
}

async function deleteRatioItem(itemId) {
    if (!isAdmin) return;
    const item = ratioCoinItems.find(i => i.id === itemId);
    if (!item) return;
    if (!confirm(`確定要刪除「${item.name}」嗎？`)) return;
    ratioCoinItems = ratioCoinItems.filter(i => i.id !== itemId);
    delete ratioPrices[itemId];
    renderRatioCoins();
    await saveRatioItems();
}

// --- 休息經驗計算 ---
function calculateRestExp() {
    const current = parseFloat(document.getElementById('restCurrent').value) || 0;
    const after   = parseFloat(document.getElementById('restAfter').value)   || 0;
    if (after <= current) { alert('獲得後的數值必須大於當前數值！'); return; }

    const perMinute   = after - current;
    const accumulated = current / perMinute;
    const maxExp      = Math.round(perMinute * 60 * 24);
    const remainMin   = Math.max(0, 60 * 24 - accumulated);

    const accumHours   = Math.floor(accumulated / 60);
    const accumMinutes = Math.floor(accumulated % 60);
    const remainHours  = Math.floor(remainMin / 60);
    const remainMins   = Math.floor(remainMin % 60);

    document.getElementById('restAccumTime').innerText  = `${accumHours}小時${accumMinutes}分`;
    document.getElementById('restRemainTime').innerText = `${remainHours}小時${remainMins}分`;
    document.getElementById('restMaxExp').innerText     = maxExp.toLocaleString();
}

// ==== 網站更新提醒 ====
// 比對線上 index.html 裡 main.js 的 ?v= 和目前開著的版本，不同就提醒；不自動重新整理，避免清掉正在填的內容
const SITE_VERSION = new URL(import.meta.url).searchParams.get('v');
let siteChecked = Date.now(), siteSkipped = SITE_VERSION; // siteSkipped：按 ✕ 關掉的版本，不再提醒
let siteFound = '';
async function checkSiteVersion() {
    siteChecked = Date.now();
    try {
        const res = await fetch(`./index.html?t=${siteChecked}`, { cache: 'no-store' });
        const v = res.ok && (await res.text()).match(/main\.js\?v=([\w-]+)/)?.[1];
        if (!v) return;
        siteFound = v;
        document.getElementById('site-update').hidden = v === SITE_VERSION || v === siteSkipped;
    } catch (e) { /* 沒有網路，下次再檢查 */ }
}
if (SITE_VERSION) {
    // 每 10 分鐘檢查一次；切回來時也檢查，但至少隔 1 分鐘
    setInterval(() => { if (document.visibilityState === 'visible') checkSiteVersion(); }, 10 * 60000);
    const back = () => { if (document.visibilityState === 'visible' && Date.now() - siteChecked > 60000) checkSiteVersion(); };
    document.addEventListener('visibilitychange', back);
    window.addEventListener('focus', back);
    document.getElementById('site-update-skip').addEventListener('click', () => { siteSkipped = siteFound; document.getElementById('site-update').hidden = true; });
    document.getElementById('site-update-ok').addEventListener('click', async e => {
        e.target.disabled = true;
        // 先存個人設定、把瀏覽器記住的舊首頁換掉；最多等 3 秒，沒存到的下次自動載入會補存
        const ready = Promise.allSettled([saveAllToCloud(false, true), fetch(location.pathname, { cache: 'reload' })]);
        await Promise.race([ready, new Promise(r => setTimeout(r, 3000))]);
        location.reload();
    });
}
