# 魚先生透明狀態素材 v1

地端與雲端各七張完整透明狀態圖。使用內建 imagegen 依已確認草稿逐張生成；此版採整張狀態圖切換，沒有獨立眼睛、魚鰭與麥克風動畫層。

## 檔案

- `local/`、`cloud/`：每狀態各有 `@1x`（192×192）、`@2x`（384×384）的透明 PNG 與 WebP。
- 各模式 `masters/`：高解析度透明原圖，供後續編修，不隨產品載入。
- `states.json`：模式、狀態、圖檔與尺寸清單。
- `resolve-state.mjs`：獨立解析器，不依賴應用程式框架。
- `preview.html`：模式／狀態切換，以及白、黑、鮮豔色背景的 96px 預覽。
- `validation.json`：原圖透明度檢查與匯出紀錄。
- `PROMPTS.json`：生成提示詞。

## 前端接法

這是新角色的 `state-composite` 格式，不能直接當成現有八層 `layers.json` 使用。依 `states.json` 的 `modes[mode].states[state]` 選擇 `src` 或 `src2x`，以普通 `<img>` 顯示。路徑相對於此資料夾。正式畫布建議 128 CSS px，角色約佔其中 96 px。

狀態：`idle`、`listening`、`processing`、`approval`、`suggestion`、`paused`、`sleep`。既有應用狀態 `working` 對應 `processing`、`awaiting` 對應 `approval`、`dnd` 對應 `paused`；休眠需應用自行提供明確狀態。不要把 paused 自動當成 sleep。

模式由實際模型執行位置決定；切換或 fallback 後同步更新，不以供應商品牌或代理網址推測。未知模式由解析器拋錯，避免錯誤宣告為地端。未知工作狀態退回待命。

每張圖統一正方形畫布、底線 87.5%，可見範圍最多 75%，預留漂浮空間。逐張生成仍有姿勢與比例細微變化；建議狀態切換使用 160ms 透明度淡入，勿做快速逐幀播放。最多同時兩張圖；完成後卸載舊圖。減少動態、休眠或暫停時直接切換，不做循環動畫或即時模糊。

WebP 為建議 runtime 檔，192 與 384 兩組每模式總計需低於 600,000 bytes；PNG 為無損備用，不要兩種格式一起打包。高解析 masters 與 QA 截圖不計入 runtime。

本次僅交付設計素材與獨立預覽，未變更產品前端、外殼或其他角色。48px 以下的專用簡化造型尚未製作，請勿宣稱為小尺寸優化版本。

重新匯出：在專案根目錄執行 `node docs/design/build-finley-assets.cjs`。
