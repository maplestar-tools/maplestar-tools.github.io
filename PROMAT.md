# 楓星工具箱 — 協作說明

楓之谷工具網頁，純 HTML / CSS / JavaScript，沒有打包步驟，資料存在 Firebase Firestore。
線上版：https://maplestar-tools.github.io/

## 檔案
- `index.html`：頁面結構（首頁、團隊分紅、裝備計算、經驗計算、分隊出團、比值計算、管理員設定視窗）
- `main.js`：所有功能邏輯，用「// ==== 區塊註解」分區
- `style.css`：樣式
- `timer-worker.js`：經驗計算的計時器，在獨立執行緒跑
- `prototype/`：裝備計算改版的樣板與規格，新版上線並確認沒問題後刪除
- `CLAUDE.md`：Claude 開新對話時自動讀取，記錄進行中的工作

## 資料存放
- `shared_data/*`：全隊共用（`team_data` 隊員、王、掉落物、管理員、額外花費項目；`shared_history` 結算紀錄；`exp_records` 經驗紀錄；`party_plans` 分隊出團；`ratio_items` 比值品項）
- `player_data/{代碼}`、`player_history/{代碼}`：個人設定與個人結算紀錄
- localStorage：個人設定、歷史紀錄、自動載入、截圖框選座標
- 可能多人同時使用：共用文件不要直接用 `setDoc` 寫入，要用 `createSharedStore`（合併各自的變更）或 `runTransaction`，否則會蓋掉別人的資料
- 使用者輸入的文字放進 `innerHTML` 前，一律用 `escapeHtml()` 轉換
- 個人代碼要先成功載入（`loadedKeycode`）才會自動存檔

## 規則
1. 改動前先討論，說明會影響哪些檔案，確認方向後再改
2. 有疑問先問，不要自己假設
3. 直接修改檔案，改完用文字說明改了哪裡
4. 保留舊註解，新增處加繁體中文註解
5. 測試時不要寫入正式的 Firestore 資料
6. 先推到分支，確認後再合併到 `main`
