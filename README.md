# Aibo Web — 溫潤陪伴型 Live2D 數位生命體（GitHub Pages / PWA）

以乾淨現代的前端工程架構重構 **Aibo**，專為 **GitHub Pages 靜態部署** 與 **純前端 BYOK（Bring Your Own Key）隱私** 打造。

將桌面版 Aibo 最迷人的數位生命體靈魂（Live2D 角色、海馬體神經圖譜、生理情緒代謝、自主演化與微調資料集），全面升級為 TypeScript 嚴格型別、原生 Tool Calling、資料驅動安全演化與 IndexedDB 持久化架構。

## 核心架構亮點

- **Live2D 伴侶舞台（[Live2DStage.tsx](src/components/Live2DStage.tsx)）**
  - 內建 UG Cubism 4 Live2D 模型、60 FPS 平滑 LERP 視線追蹤、點擊互動與原生工具控制表情（`set_expression`）。
  - 支援一鍵切換「輕量靜態頭像模式」（省電／無 WebGL 自動無縫降級）。
- **海馬體神經記憶圖譜（[hippocampus.ts](src/services/hippocampus.ts)）**
  - 採用鄰接表擴散激活（Spreading Activation）實作生物語義檢索（Graph RAG），**每輪對話即時喚醒相關記憶**並結合 `core / archival` 分層控制 Token 成本。
  - 內建互動式 SVG 神經圖譜檢視、雜訊過濾、自然衰減、**匯出 Obsidian `MEMORY.md`**，以及直接**匯入舊版桌面 Aibo 的 `NEURAL_STORAGE_LONG.json`**。
- **資料驅動安全演化（[dnaValidator.ts](src/services/dnaValidator.ts) / [evolutionEngine.ts](src/services/evolutionEngine.ts)）**
  - 徹底取代高風險的改寫 JS 原始碼與 `location.reload()`，改以嚴格 Schema 與生理範圍驗證管理 DNA 基因提案，支援預覽套用、完整版本歷史與一鍵回滾。
- **多模型串流與原生 Tool Calling（[aiClient.ts](src/services/aiClient.ts)）**
  - 統一支援 **Google Gemini**、**OpenAI / 相容端點**（含本機 LM Studio / Ollama / OpenRouter）、**Anthropic Claude**，皆支援 SSE 即時串流、多模態圖片上傳與 `Ctrl+V` 貼圖、400 降級重試、每日太平洋午夜重置用量統計與免設定體驗模式。
- **RLHF 對話評價與微調匯出（[storage.ts](src/services/storage.ts)）**
  - 每則回覆旁可直接標記「滿意」或「待精修＋備註」，一鍵匯出標準 Alpaca JSON（`aibo_train_dataset.json`）供 Unsloth QLoRA 微調使用。

## 本地開發與驗證

```bash
npm install
npm run dev      # 啟動開發伺服器
npm run lint     # Oxlint 程式碼檢查
npm run test     # Vitest 核心邏輯單元測試
npm run build    # TypeScript 嚴格編譯 + Vite 打包
```

## GitHub Pages 自動部署

本專案已於 [vite.config.ts](vite.config.ts) 設定 `base: './'`，並內建 [.github/workflows/ci.yml](.github/workflows/ci.yml) 與 [.github/workflows/deploy.yml](.github/workflows/deploy.yml)。推送至 GitHub 並於 Repository Settings → Pages 選擇 **GitHub Actions** 即可自動上線並支援手機安裝為 PWA。
