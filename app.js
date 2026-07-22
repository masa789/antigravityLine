// 平行線間ピクセル計測ツール - アプリケーションロジック

// 状態管理用オブジェクト
const state = {
    opencvReady: false,
    imageLoaded: false,
    originalImage: null, // HTMLImageElement
    scaledWidth: 0,
    scaledHeight: 0,
    scaleRatio: 1.0, // 元画像サイズ / キャンバス表示サイズ

    // OpenCV用Mat
    srcMat: null,
    
    // 検出された直線リスト（元の画像座標系）
    // 各直線オブジェクト: { id, x1, y1, x2, y2, length, angle }
    detectedLines: [],
    
    // ユーザー選択状態（元の画像座標系での参照）
    selectedLine1: null,
    selectedLine2: null,
    hoveredLine: null,
    
    // 測定結果
    pixelDistance: null,
    physicalDistance: null,
    angleDifference: null,
    
    // キャリブレーション設定 (デフォルト 100px = 10mm)
    calPx: 100,
    calPhys: 10.0,
    calUnit: 'mm'
};

// UI要素の取得
const el = {
    loaderOverlay: document.getElementById('loader-overlay'),
    dropZone: document.getElementById('drop-zone'),
    fileInput: document.getElementById('file-input'),
    canvasWrapper: document.getElementById('canvas-wrapper'),
    imgCanvas: document.getElementById('image-canvas'),
    overlayCanvas: document.getElementById('overlay-canvas'),
    
    // ボタン
    btnReset: document.getElementById('btn-reset'),
    btnApplyCalibration: document.getElementById('btn-apply-calibration'),
    
    // パラメータ
    sliderCanny1: document.getElementById('slider-canny1'),
    sliderCanny2: document.getElementById('slider-canny2'),
    sliderHoughThresh: document.getElementById('slider-hough-thresh'),
    sliderMinLen: document.getElementById('slider-min-len'),
    sliderMaxGap: document.getElementById('slider-max-gap'),
    sliderAngleThresh: document.getElementById('slider-angle-thresh'),
    
    // パラメータ数値表示
    valCanny1: document.getElementById('val-canny1'),
    valCanny2: document.getElementById('val-canny2'),
    valHoughThresh: document.getElementById('val-hough-thresh'),
    valMinLen: document.getElementById('val-min-len'),
    valMaxGap: document.getElementById('val-max-gap'),
    valAngleThresh: document.getElementById('val-angle-thresh'),
    
    // キャリブレーション入力
    calPixels: document.getElementById('cal-pixels'),
    calPhysical: document.getElementById('cal-physical'),
    calUnitInput: document.getElementById('cal-unit'),
    
    // 結果表示
    statusBadge: document.getElementById('status-badge'),
    resPixels: document.getElementById('res-pixels'),
    resPhysical: document.getElementById('res-physical'),
    resUnit: document.getElementById('res-unit'),
    resAngleDiff: document.getElementById('res-angle-diff'),
    guidanceText: document.getElementById('guidance-text')
};

// ==========================================
// 1. 初期化 & OpenCV読み込み
// ==========================================

// OpenCVが利用可能になるのをポーリング監視して待つ
(function initOpenCvLoader() {
    const start = Date.now();
    const timeout = 45000; // WASMのパースも含め、最大45秒間待つ
    
    // エラーハンドラー
    function handleLoadError(errorMsg) {
        alert('OpenCV.js の初期化に失敗しました: ' + errorMsg);
        el.loaderOverlay.querySelector('h2').textContent = '初期化失敗';
        el.loaderOverlay.querySelector('p').textContent = errorMsg;
        el.loaderOverlay.querySelector('.spinner').style.animationPlayState = 'paused';
    }
    
    const interval = setInterval(() => {
        // 1. window.cv が定義されたか確認
        if (typeof window.cv !== 'undefined') {
            const cvObj = window.cv;
            
            // 2. window.cv が Promise オブジェクトの場合 (v4.11.0 / v5.0.0 など)
            if (cvObj instanceof Promise) {
                clearInterval(interval);
                cvObj.then((resolvedCv) => {
                    window.cv = resolvedCv; // 本物の cv オブジェクトに置き換える
                    state.opencvReady = true;
                    initApp();
                }).catch((err) => {
                    handleLoadError(err.message || 'Promiseが拒否されました');
                });
                return;
            }
            
            // 3. window.cv がすでに初期化された実オブジェクトの場合 (Mat などが存在)
            if (cvObj.Mat) {
                clearInterval(interval);
                state.opencvReady = true;
                initApp();
                return;
            }
            
            // 4. 従来の onRuntimeInitialized コールバックの設定が必要な場合
            // (まだ Mat などが存在しない場合、かつコールバックが未定義ならフックする)
            if (typeof cvObj.onRuntimeInitialized === 'undefined') {
                cvObj.onRuntimeInitialized = () => {
                    clearInterval(interval);
                    state.opencvReady = true;
                    initApp();
                };
            }
        }
        
        // タイムアウト判定
        if (Date.now() - start > timeout) {
            clearInterval(interval);
            handleLoadError('WebAssemblyモジュールの読み込みがタイムアウトしました。');
        }
    }, 100);
})();

function initApp() {
    console.log('OpenCV.js is ready and initialized.');
    
    // ローダー非表示
    el.loaderOverlay.style.opacity = 0;
    setTimeout(() => {
        el.loaderOverlay.style.display = 'none';
    }, 500);
    
    setupEventListeners();
    updateStatus('ready', '画像をアップロードしてください。');
}

// ==========================================
// 2. イベントリスナーの設定
// ==========================================
function setupEventListeners() {
    // ドラッグ＆ドロップ
    el.dropZone.addEventListener('dragover', (e) => {
        e.preventDefault();
        el.dropZone.classList.add('dragover');
    });
    
    el.dropZone.addEventListener('dragleave', () => {
        el.dropZone.classList.remove('dragover');
    });
    
    el.dropZone.addEventListener('drop', (e) => {
        e.preventDefault();
        el.dropZone.classList.remove('dragover');
        if (e.dataTransfer.files.length > 0) {
            handleImageFile(e.dataTransfer.files[0]);
        }
    });
    
    // ファイル選択
    el.fileInput.addEventListener('change', (e) => {
        if (e.target.files.length > 0) {
            handleImageFile(e.target.files[0]);
        }
    });
    
    // スライダー更新イベント
    const sliders = [
        { slider: el.sliderCanny1, val: el.valCanny1, key: 'canny1' },
        { slider: el.sliderCanny2, val: el.valCanny2, key: 'canny2' },
        { slider: el.sliderHoughThresh, val: el.valHoughThresh, key: 'houghThresh' },
        { slider: el.sliderMinLen, val: el.valMinLen, key: 'minLen' },
        { slider: el.sliderMaxGap, val: el.valMaxGap, key: 'maxGap' }
    ];
    
    sliders.forEach(item => {
        item.slider.addEventListener('input', (e) => {
            item.val.textContent = e.target.value;
            if (state.imageLoaded) {
                detectLines();
                redrawOverlay();
            }
        });
    });
    
    // 角度しきい値スライダー
    el.sliderAngleThresh.addEventListener('input', (e) => {
        el.valAngleThresh.textContent = parseFloat(e.target.value).toFixed(1) + '°';
        if (state.imageLoaded && state.selectedLine1 && state.selectedLine2) {
            calculateMeasurement();
            redrawOverlay();
        }
    });
    
    // ボタン操作
    el.btnReset.addEventListener('click', resetSelection);
    el.btnApplyCalibration.addEventListener('click', applyCalibrationSettings);
    
    // キャンバス上のマウス操作（オーバーレイキャンバスにバインド）
    el.overlayCanvas.addEventListener('mousemove', handleMouseMove);
    el.overlayCanvas.addEventListener('click', handleCanvasClick);
    el.overlayCanvas.addEventListener('mouseleave', () => {
        if (state.hoveredLine !== null) {
            state.hoveredLine = null;
            redrawOverlay();
        }
    });
}

// ==========================================
// 3. 画像ファイルの読込 & 前処理
// ==========================================
function handleImageFile(file) {
    if (!file.type.match('image.*')) {
        alert('画像ファイルを選択してください。');
        return;
    }
    
    const reader = new FileReader();
    reader.onload = function(e) {
        const img = new Image();
        img.onload = function() {
            processNewImage(img);
        };
        img.src = e.target.result;
    };
    reader.readAsDataURL(file);
}

function processNewImage(img) {
    state.originalImage = img;
    state.imageLoaded = true;
    
    // 表示用のサイズ制限 (アスペクト比維持、最大幅800px / 最大高さ600px)
    const maxWidth = 800;
    const maxHeight = 600;
    let width = img.width;
    let height = img.height;
    
    if (width > maxWidth) {
        height = (maxWidth / width) * height;
        width = maxWidth;
    }
    if (height > maxHeight) {
        width = (maxHeight / height) * width;
        height = maxHeight;
    }
    
    state.scaledWidth = Math.round(width);
    state.scaledHeight = Math.round(height);
    state.scaleRatio = img.width / state.scaledWidth; // 元画像と表示キャンバスの比率
    
    // キャンバスサイズ設定
    el.imgCanvas.width = state.scaledWidth;
    el.imgCanvas.height = state.scaledHeight;
    el.overlayCanvas.width = state.scaledWidth;
    el.overlayCanvas.height = state.scaledHeight;
    
    // 画像の描画
    const ctx = el.imgCanvas.getContext('2d');
    ctx.drawImage(img, 0, 0, state.scaledWidth, state.scaledHeight);
    
    // UI表示切り替え
    el.dropZone.style.display = 'none';
    el.canvasWrapper.style.display = 'inline-block';
    el.btnReset.disabled = false;
    
    // OpenCVのMatを作成
    if (state.srcMat) state.srcMat.delete();
    // 描画したキャンバスからMatを作成することでリサイズ済みのデータとして扱う
    state.srcMat = cv.imread(el.imgCanvas);
    
    // 直線検出の実行
    resetSelection();
    detectLines();
    redrawOverlay();
    
    updateStatus('ready', 'キャンバス上の直線（白）を選択してください。1本目を選択してください。');
}

// ==========================================
// 4. OpenCV.js による直線検出パイプライン
// ==========================================
function detectLines() {
    if (!state.opencvReady || !state.srcMat) return;
    
    let grayMat = new cv.Mat();
    let blurMat = new cv.Mat();
    let edgesMat = new cv.Mat();
    let linesMat = new cv.Mat();
    
    try {
        // 1. グレースケール化
        cv.cvtColor(state.srcMat, grayMat, cv.COLOR_RGBA2GRAY, 0);
        
        // 2. ガウシアンフィルタによるノイズ低減
        let ksize = new cv.Size(5, 5);
        cv.GaussianBlur(grayMat, blurMat, ksize, 0, 0, cv.BORDER_DEFAULT);
        
        // 3. Cannyエッジ検出
        const th1 = parseInt(el.sliderCanny1.value);
        const th2 = parseInt(el.sliderCanny2.value);
        cv.Canny(blurMat, edgesMat, th1, th2, 3, false);
        
        // 4. 確率的ハフ変換 (HoughLinesP)
        const threshold = parseInt(el.sliderHoughThresh.value);
        const minLineLength = parseInt(el.sliderMinLen.value);
        const maxLineGap = parseInt(el.sliderMaxGap.value);
        
        // パラメータ: 画像, 出力, rho(1px), theta(1度=PI/180), threshold, minLineLength, maxLineGap
        cv.HoughLinesP(edgesMat, linesMat, 1, Math.PI / 180, threshold, minLineLength, maxLineGap);
        
        // 5. 検出された直線を配列に格納
        state.detectedLines = [];
        // 環境やビルドバージョンによって、rows ではなく cols に検出数が入る場合があるため、大きい方を採用します
        const numLines = Math.max(linesMat.rows, linesMat.cols);
        console.log(`Detected raw lines: ${numLines} (rows: ${linesMat.rows}, cols: ${linesMat.cols})`);
        
        for (let i = 0; i < numLines; ++i) {
            // HoughLinesPの出力は [x1, y1, x2, y2]
            const x1 = linesMat.data32S[i * 4];
            const y1 = linesMat.data32S[i * 4 + 1];
            const x2 = linesMat.data32S[i * 4 + 2];
            const y2 = linesMat.data32S[i * 4 + 3];
            
            // 線分の長さ
            const length = Math.hypot(x2 - x1, y2 - y1);
            
            // 角度 (0〜180度に正規化)
            let angle = Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI;
            if (angle < 0) {
                angle += 180;
            }
            if (angle >= 180) {
                angle -= 180;
            }
            
            state.detectedLines.push({
                id: i,
                x1: x1,
                y1: y1,
                x2: x2,
                y2: y2,
                length: length,
                angle: angle
            });
        }
        
        console.log(`Detected lines: ${state.detectedLines.length}`);
        
    } catch (err) {
        console.error('Error during line detection:', err);
    } finally {
        // メモリリーク防止のためMatオブジェクトを明示的に解放
        grayMat.delete();
        blurMat.delete();
        edgesMat.delete();
        linesMat.delete();
    }
}

// ==========================================
// 5. インタラクション (ホバー & クリック選択)
// ==========================================

// 点P(px, py)から線分AB(ax, ay)-(bx, by)への最短距離と、その線分上の最近傍点を計算する
function getDistanceToSegment(px, py, ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    const l2 = dx * dx + dy * dy;
    
    if (l2 === 0) {
        // 線分が点の場合
        return {
            dist: Math.hypot(px - ax, py - ay),
            x: ax,
            y: ay
        };
    }
    
    // 射影係数 t の算出。t = ((P-A)・(B-A)) / |B-A|^2
    let t = ((px - ax) * dx + (py - ay) * dy) / l2;
    t = Math.max(0, Math.min(1, t)); // 線分上にクリップ
    
    const nearestX = ax + t * dx;
    const nearestY = ay + t * dy;
    
    return {
        dist: Math.hypot(px - nearestX, py - nearestY),
        x: nearestX,
        y: nearestY
    };
}

// マウス座標に最も近い直線を探す
function findClosestLine(mx, my) {
    if (state.detectedLines.length === 0) return null;
    
    let closestLine = null;
    let minDist = 12; // 選択の感度（許容ピクセル距離）
    
    state.detectedLines.forEach(line => {
        // 表示サイズ座標系に変換して距離を判定
        const ax = line.x1;
        const ay = line.y1;
        const bx = line.x2;
        const by = line.y2;
        
        const result = getDistanceToSegment(mx, my, ax, ay, bx, by);
        if (result.dist < minDist) {
            minDist = result.dist;
            closestLine = line;
        }
    });
    
    return closestLine;
}

function handleMouseMove(e) {
    if (!state.imageLoaded || state.detectedLines.length === 0) return;
    
    const rect = el.overlayCanvas.getBoundingClientRect();
    // キャンバス上の表示解像度に基づいたマウス位置
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    
    const closest = findClosestLine(mx, my);
    
    // ホバー対象が変更された場合のみ再描画
    if (state.hoveredLine !== closest) {
        state.hoveredLine = closest;
        redrawOverlay();
    }
}

function handleCanvasClick(e) {
    if (!state.imageLoaded || state.detectedLines.length === 0) return;
    
    if (state.hoveredLine) {
        const line = state.hoveredLine;
        
        if (!state.selectedLine1) {
            // 1本目の選択
            state.selectedLine1 = line;
            updateStatus('measuring', '1本目の直線を選択しました。次に2本目（平行な線）を選択してください。');
        } else if (!state.selectedLine2) {
            // 2本目の選択（1本目と同じ直線は選べない）
            if (line.id === state.selectedLine1.id) {
                updateStatus('measuring', '同じ直線は選択できません。別の直線を選択してください。');
                return;
            }
            state.selectedLine2 = line;
            calculateMeasurement();
        } else {
            // 既に2本選択されている状態でクリックした場合は、リセットして新しく1本目を選択
            state.selectedLine1 = line;
            state.selectedLine2 = null;
            state.pixelDistance = null;
            state.physicalDistance = null;
            state.angleDifference = null;
            updateStatus('measuring', '新しく1本目の直線を選択しました。2本目を選択してください。');
            
            // 結果表示をリセット
            el.resPixels.innerHTML = `- <span class="unit">px</span>`;
            el.resPhysical.innerHTML = `- <span class="unit">${state.calUnit}</span>`;
            el.resAngleDiff.innerHTML = `- <span class="unit">°</span>`;
        }
        
        state.hoveredLine = null;
        redrawOverlay();
    }
}

function resetSelection() {
    state.selectedLine1 = null;
    state.selectedLine2 = null;
    state.hoveredLine = null;
    state.pixelDistance = null;
    state.physicalDistance = null;
    state.angleDifference = null;
    
    el.resPixels.innerHTML = `- <span class="unit">px</span>`;
    el.resPhysical.innerHTML = `- <span class="unit">${state.calUnit}</span>`;
    el.resAngleDiff.innerHTML = `- <span class="unit">°</span>`;
    
    if (state.imageLoaded) {
        updateStatus('ready', '1本目の直線を選択してください。');
        redrawOverlay();
    } else {
        updateStatus('idle', '画像未読込');
    }
}

// ==========================================
// 6. 距離・角度差計算 & キャリブレーション
// ==========================================
function calculateMeasurement() {
    try {
        const l1 = state.selectedLine1;
        const l2 = state.selectedLine2;
        
        if (!l1 || !l2) return;
        
        // 1. 角度差の計算 (0〜90度の範囲にする)
        let angleDiff = Math.abs(l1.angle - l2.angle);
        angleDiff = Math.min(angleDiff, 180 - angleDiff);
        state.angleDifference = angleDiff;
        
        // 角度しきい値の取得
        const maxAngleThresh = parseFloat(el.sliderAngleThresh.value);
        
        if (angleDiff > maxAngleThresh) {
            // 平行ではないと判定
            state.pixelDistance = null;
            state.physicalDistance = null;
            
            el.resPixels.innerHTML = `<span class="error-text">ERR</span>`;
            el.resPhysical.innerHTML = `<span class="error-text">非平行</span>`;
            el.resAngleDiff.innerHTML = `${angleDiff.toFixed(2)} <span class="unit">°</span>`;
            
            updateStatus('error', `選択された2本の直線は平行ではありません（角度差: ${angleDiff.toFixed(2)}°）。角度差が ${maxAngleThresh}°以内の線を選択するか、しきい値を調整してください。`);
            return;
        }
        
        // 2. 距離計算（垂線の長さ）
        // 1本目の線分の中点 M
        const mx = (l1.x1 + l1.x2) / 2;
        const my = (l1.y1 + l1.y2) / 2;
        
        // 2本目の直線: ax + by + c = 0
        const x3 = l2.x1;
        const y3 = l2.y1;
        const x4 = l2.x2;
        const y4 = l2.y2;
        
        const a = y3 - y4;
        const b = x4 - x3;
        const c = x3 * y4 - x4 * y3;
        
        const denominator = Math.hypot(a, b);
        
        if (denominator === 0) {
            state.pixelDistance = 0;
        } else {
            // 点 M(mx, my) から直線2への距離
            const canvasDist = Math.abs(a * mx + b * my + c) / denominator;
            state.pixelDistance = canvasDist * state.scaleRatio;
        }
        
        // 3. キャリブレーションの適用
        calculatePhysicalDistance();
        
        // 結果の表示更新
        el.resPixels.innerHTML = `${state.pixelDistance.toFixed(1)} <span class="unit">px</span>`;
        el.resAngleDiff.innerHTML = `${angleDiff.toFixed(2)} <span class="unit">°</span>`;
        
        updateStatus('success', '計測完了。平行な直線の距離を計測しました。必要に応じて実寸法キャリブレーションを行ってください。');
    } catch (err) {
        console.error('Error during measurement calculation:', err);
        updateStatus('error', '計算中にエラーが発生しました: ' + err.message);
    }
}

function calculatePhysicalDistance() {
    if (state.pixelDistance !== null) {
        // 比率: pxあたりの実長さ = 設定実寸法 / 設定px数
        const pxPerUnit = state.calPx / state.calPhys;
        state.physicalDistance = state.pixelDistance / pxPerUnit;
        
        el.resPhysical.innerHTML = `${state.physicalDistance.toFixed(2)} <span class="unit">${state.calUnit}</span>`;
        el.resUnit.textContent = state.calUnit;
    }
}

function applyCalibrationSettings() {
    const px = parseFloat(el.calPixels.value);
    const phys = parseFloat(el.calPhysical.value);
    const unit = el.calUnitInput.value.trim() || 'mm';
    
    if (isNaN(px) || px <= 0 || isNaN(phys) || phys <= 0) {
        alert('有効な数値を入力してください。');
        return;
    }
    
    state.calPx = px;
    state.calPhys = phys;
    state.calUnit = unit;
    
    if (state.pixelDistance !== null) {
        calculatePhysicalDistance();
    }
    
    // ガイダンスなどの更新
    el.resUnit.textContent = unit;
    
    // 測定結果が表示中なら再描画してテキストを更新
    redrawOverlay();
}

// ==========================================
// 7. キャンバス描画 (オーバーレイ)
// ==========================================
function redrawOverlay() {
    const ctx = el.overlayCanvas.getContext('2d');
    ctx.clearRect(0, 0, el.overlayCanvas.width, el.overlayCanvas.height);
    
    if (!state.imageLoaded) return;
    
    // 1. 検出されたすべての直線を薄く描画
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
    
    state.detectedLines.forEach(line => {
        // 既に選択されているものはスキップ（後で強調描画する）
        if (state.selectedLine1 && line.id === state.selectedLine1.id) return;
        if (state.selectedLine2 && line.id === state.selectedLine2.id) return;
        
        ctx.beginPath();
        ctx.moveTo(line.x1, line.y1);
        ctx.lineTo(line.x2, line.y2);
        ctx.stroke();
    });
    
    // 2. ホバー中の直線をハイライト (オレンジ)
    if (state.hoveredLine) {
        const isSelected1 = state.selectedLine1 && state.hoveredLine.id === state.selectedLine1.id;
        const isSelected2 = state.selectedLine2 && state.hoveredLine.id === state.selectedLine2.id;
        
        if (!isSelected1 && !isSelected2) {
            ctx.lineWidth = 4;
            ctx.strokeStyle = 'rgba(255, 165, 0, 0.85)';
            ctx.shadowBlur = 8;
            ctx.shadowColor = 'rgba(255, 165, 0, 0.6)';
            
            ctx.beginPath();
            ctx.moveTo(state.hoveredLine.x1, state.hoveredLine.y1);
            ctx.lineTo(state.hoveredLine.x2, state.hoveredLine.y2);
            ctx.stroke();
            
            // シャドウ効果をリセット
            ctx.shadowBlur = 0;
        }
    }
    
    // 3. 選択された直線1を描画 (シアン)
    if (state.selectedLine1) {
        ctx.lineWidth = 4;
        ctx.strokeStyle = '#00b4d8';
        ctx.shadowBlur = 10;
        ctx.shadowColor = 'rgba(0, 180, 216, 0.7)';
        
        ctx.beginPath();
        ctx.moveTo(state.selectedLine1.x1, state.selectedLine1.y1);
        ctx.lineTo(state.selectedLine1.x2, state.selectedLine1.y2);
        ctx.stroke();
        
        // 始点・終点・中点マーク
        drawPoint(ctx, state.selectedLine1.x1, state.selectedLine1.y1, '#00b4d8');
        drawPoint(ctx, state.selectedLine1.x2, state.selectedLine1.y2, '#00b4d8');
        
        ctx.shadowBlur = 0;
    }
    
    // 4. 選択された直線2を描画 (グリーン)
    if (state.selectedLine2) {
        ctx.lineWidth = 4;
        ctx.strokeStyle = '#06d6a0';
        ctx.shadowBlur = 10;
        ctx.shadowColor = 'rgba(6, 214, 160, 0.7)';
        
        ctx.beginPath();
        ctx.moveTo(state.selectedLine2.x1, state.selectedLine2.y1);
        ctx.lineTo(state.selectedLine2.x2, state.selectedLine2.y2);
        ctx.stroke();
        
        // 始点・終点・中点マーク
        drawPoint(ctx, state.selectedLine2.x1, state.selectedLine2.y1, '#06d6a0');
        drawPoint(ctx, state.selectedLine2.x2, state.selectedLine2.y2, '#06d6a0');
        
        ctx.shadowBlur = 0;
    }
    
    // 5. 平行判定＆計測が成功している場合、寸法線とテキストを描画
    if (state.selectedLine1 && state.selectedLine2 && state.pixelDistance !== null) {
        const l1 = state.selectedLine1;
        const l2 = state.selectedLine2;
        
        // 1本目の中点 M
        const mx = (l1.x1 + l1.x2) / 2;
        const my = (l1.y1 + l1.y2) / 2;
        
        // 2本目の直線式: ax + by + c = 0
        const x3 = l2.x1;
        const y3 = l2.y1;
        const x4 = l2.x2;
        const y4 = l2.y2;
        const a = y3 - y4;
        const b = x4 - x3;
        
        const abSquare = a * a + b * b;
        
        if (abSquare > 0) {
            // 中点 M から直線2への垂線の足 H を求める
            const c = x3 * y4 - x4 * y3;
            const t = (a * mx + b * my + c) / abSquare;
            const hx = mx - a * t;
            const hy = my - b * t;
            
            // 垂線（寸法線）の描画 (ネオンピンク)
            ctx.lineWidth = 2;
            ctx.strokeStyle = '#ff007f';
            ctx.setLineDash([4, 4]); // 破線
            ctx.shadowBlur = 6;
            ctx.shadowColor = 'rgba(255, 0, 127, 0.5)';
            
            ctx.beginPath();
            ctx.moveTo(mx, my);
            ctx.lineTo(hx, hy);
            ctx.stroke();
            
            ctx.setLineDash([]); // 実線に戻す
            
            // 端点に垂直な小さなライン（T字の端）を描画して寸法線らしくする
            // 垂線ベクトル (hx-mx, hy-my)
            const vx = hx - mx;
            const vy = hy - my;
            const vLen = Math.hypot(vx, vy);
            
            if (vLen > 0) {
                // 垂線に対する直交単位ベクトル
                const ux = -vy / vLen;
                const uy = vx / vLen;
                const tickLen = 8; // 端線の半分の長さ
                
                // M側の端線
                ctx.beginPath();
                ctx.moveTo(mx - ux * tickLen, my - uy * tickLen);
                ctx.lineTo(mx + ux * tickLen, my + uy * tickLen);
                ctx.stroke();
                
                // H側の端線
                ctx.beginPath();
                ctx.moveTo(hx - ux * tickLen, hy - uy * tickLen);
                ctx.lineTo(hx + ux * tickLen, hy + uy * tickLen);
                ctx.stroke();
            }
            
            // 寸法線の中点付近にラベル（距離）を表示
            const textX = (mx + hx) / 2;
            const textY = (my + hy) / 2;
            
            const pxText = `${state.pixelDistance.toFixed(1)} px`;
            const physText = state.physicalDistance !== null ? 
                ` (${state.physicalDistance.toFixed(2)} ${state.calUnit})` : '';
            const fullText = pxText + physText;
            
            ctx.shadowBlur = 0; // テキストの影を消す
            
            ctx.font = 'bold 12px Outfit, Noto Sans JP, sans-serif';
            const textWidth = ctx.measureText(fullText).width;
            
            // テキスト背景（読みやすさのため）
            ctx.fillStyle = 'rgba(8, 9, 20, 0.85)';
            ctx.fillRect(textX - textWidth / 2 - 6, textY - 10, textWidth + 12, 20);
            
            // テキスト境界線
            ctx.strokeStyle = 'rgba(255, 0, 127, 0.4)';
            ctx.lineWidth = 1;
            ctx.strokeRect(textX - textWidth / 2 - 6, textY - 10, textWidth + 12, 20);
            
            // テキスト描画
            ctx.fillStyle = '#ff007f';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(fullText, textX, textY);
        }
    }
}

function drawPoint(ctx, x, y, color) {
    ctx.beginPath();
    ctx.arc(x, y, 4, 0, 2 * Math.PI);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
}

// ==========================================
// 8. ユーティリティ (ステータス・ガイダンス)
// ==========================================
function updateStatus(type, message) {
    // バッジのスタイル更新
    el.statusBadge.className = 'status-badge';
    el.statusBadge.classList.add(`status-${type}`);
    
    const badgeText = {
        idle: '画像未読込',
        ready: '準備完了',
        measuring: '測定中',
        success: '計測成功',
        error: 'エラー'
    };
    
    el.statusBadge.textContent = badgeText[type] || '不明';
    
    // ガイダンステキストの更新
    el.guidanceText.textContent = message;
    
    // ステータスに応じたボーダー色変更
    const resultCard = document.querySelector('.result-card');
    if (type === 'success') {
        resultCard.style.setProperty('--color-primary', 'var(--color-success)');
    } else if (type === 'error') {
        resultCard.style.setProperty('--color-primary', 'var(--color-danger)');
    } else if (type === 'measuring') {
        resultCard.style.setProperty('--color-primary', 'var(--color-accent-2)');
    } else {
        resultCard.style.setProperty('--color-primary', '#00f2fe');
    }
}
