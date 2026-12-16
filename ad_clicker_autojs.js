/*
 * 番茄免费小说 · 开宝箱领时长  (v24 完整版)
 * ================================================================
 * 倒计时规则：
 *   - 只认含“可领 / 听书时长”的右侧锚点，取最靠右 bounds.left
 *   - 黑名单 /^\s*\d+\s*秒\s*$/（左侧31秒）永不参与就绪判定
 *   - 右侧数字绑定：自身 /(\d+)\s*秒/；或左侧同排 0~60px 纯数字
 *   - 就绪：含“可领/领取”且不再含“数字+秒”；连续2次确认（间隔400ms）才点
 *   - 归零稳定：右侧为0且连续5帧文本不变 -> 就绪确认
 *   - 双通道：无障碍优先，OCR顶部区域每800ms采样降级
 *   - 关闭×四级：无障碍文本 -> OCR -> 校准坐标 -> 比例(0.94W, 0.055H)
 *   - 兜底：右侧节点连续消失3次 / 35s无提示 / 总180s
 */

auto.waitFor();
try { console.show(); } catch (e) {}

var store = storages.create("fanqie_close_zone");

// ================================================================
// 配置区
// ================================================================]

var CHEST_BLACKLIST = [
    "做任务", "饭点", "去领取", "解锁", "最高", "已达", "上限",
    "提前", "剩余", "收听", "早餐", "午餐", "晚餐", "夜宵", "补贴"
];

var REWARD_EXACT_TEXTS = [
    "开心收下", "立即领取", "收下奖励", "收下", "领取奖励", "领取"
];
var REWARD_BLACKLIST = [
    "上限", "已达", "去领取", "做任务", "饭点", "早餐", "午餐",
    "晚餐", "夜宵", "补贴", "解锁", "最高", "提前", "剩余",
    "收听", "宝箱", "开宝箱", "时长已达"
];

var CD_CFG = {
    SAMPLE_MS: 400,
    OCR_INTERVAL_MS: 800,
    READY_CONFIRM_COUNT: 2,
    READY_CONFIRM_INTERVAL_MS: 400,
    RIGHT_DISAPPEAR_LIMIT: 3,
    NEAR_RADIUS_PX: 60,
    ROW_DIFF_PX: 40,
    FALLBACK_NO_HINT_MS: 35000,
    TOTAL_TIMEOUT_MS: 180000,
    MIN_AD_VERIFY_MS: 6000,
    CLOSE_VERIFY_MS: 1500,
    MAX_CLOSE_TRIES: 4
};

var POLL_MS = 400;
var CAL_BOX_SIZE = 56;

// ================================================================
// 全局状态
// ================================================================

var paused = false;
var isCalibrating = false;
var calTarget = "chest"; // chest | popup
var inVideo = false;

function log(s) { console.log("[v24] " + s); }

// ================================================================
// 工具函数
// ================================================================

function boundsOf(w) {
    try {
        var b = w.bounds();
        if (b.width() > 0 && b.height() > 0) return b;
    } catch (e) {}
    return null;
}

function tapAt(x, y) { try { click(x, y); } catch (e) {} }

function labelOf(w) {
    return ((w.text() || "") + " " + (w.desc() || "")).trim();
}

function isVisible(w) {
    return w && boundsOf(w) !== null;
}

function tapCenter(w) {
    var b = boundsOf(w);
    if (!b) return false;
    tapAt(b.centerX(), b.centerY());
    return true;
}

function getFixedClosePoint() {
    return {
        x: Math.floor(device.width * 0.94),
        y: Math.floor(device.height * 0.055)
    };
}

function getLoc(key) {
    var x = store.get("loc_" + key + "_x", null);
    var y = store.get("loc_" + key + "_y", null);
    if (x === null || y === null) return null;
    x = parseFloat(x);
    y = parseFloat(y);
    if (isNaN(x) || isNaN(y)) return null;
    return { x: x, y: y };
}

function saveLoc(key, x, y) {
    store.put("loc_" + key + "_x", Math.round(x));
    store.put("loc_" + key + "_y", Math.round(y));
}

function clearLoc(key) {
    store.remove("loc_" + key + "_x");
    store.remove("loc_" + key + "_y");
}

function clearAllLoc() {
    clearLoc("chest");
    clearLoc("popup");
    clearLoc("close");
}

function defaultLoc(key) {
    if (key === "chest") return { x: Math.round(device.width * 0.87), y: Math.round(device.height * 0.56) };
    if (key === "popup") return { x: Math.round(device.width * 0.50), y: Math.round(device.height * 0.58) };
    if (key === "close") return getFixedClosePoint();
    return { x: Math.round(device.width / 2), y: Math.round(device.height / 2) };
}

// ================================================================
// 悬浮窗（校准 / 重新配置 / 暂停）
// ================================================================

var btnCalibWin = null;
var btnReconfigWin = null;
var btnPauseWin = null;

function showMainButtons() {
    if (!btnCalibWin) {
        try {
            btnCalibWin = floaty.rawWindow(
                '<frame id="btn" w="76" h="46" bg="#CCAA2222">' +
                '  <text text="校准/定位" textColor="#FFFFFF" textSize="12sp" gravity="center"/>' +
                '</frame>'
            );
            btnCalibWin.setPosition(12, device.height - 260);
            btnCalibWin.setTouchable(true);
            btnCalibWin.btn.setOnTouchListener(function (v, ev) {
                if (ev.getAction() == ev.ACTION_UP) enterCalibrationMode();
                return true;
            });
        } catch (e) {}
    }
    if (!btnReconfigWin) {
        try {
            btnReconfigWin = floaty.rawWindow(
                '<frame id="btn" w="76" h="46" bg="#CC2266AA">' +
                '  <text text="重新配置" textColor="#FFFFFF" textSize="12sp" gravity="center"/>' +
                '</frame>'
            );
            btnReconfigWin.setPosition(96, device.height - 260);
            btnReconfigWin.setTouchable(true);
            btnReconfigWin.btn.setOnTouchListener(function (v, ev) {
                if (ev.getAction() == ev.ACTION_UP) {
                    clearAllLoc();
                    enterCalibrationMode();
                }
                return true;
            });
        } catch (e) {}
    }
    if (!btnPauseWin) {
        try {
            btnPauseWin = floaty.rawWindow(
                '<frame id="btn" w="76" h="46" bg="#CC444444">' +
                '  <text text="暂停/继续" textColor="#FFFFFF" textSize="12sp" gravity="center"/>' +
                '</frame>'
            );
            btnPauseWin.setPosition(180, device.height - 260);
            btnPauseWin.setTouchable(true);
            btnPauseWin.btn.setOnTouchListener(function (v, ev) {
                if (ev.getAction() == ev.ACTION_UP) {
                    paused = !paused;
                    toast(paused ? "已暂停" : "已继续");
                }
                return true;
            });
        } catch (e) {}
    }
}

// ================================================================
// 坐标校准窗口（宝箱 / 橙色按钮 / 关闭X）
// ================================================================

var calWin = null;
var calBox = null;
var calLabel = null;

function targetName(key) {
    if (key === "chest") return "右侧宝箱";
    if (key === "popup") return "橙色按钮";
    if (key === "close") return "关闭X";
    return key;
}

function updateCalBoxPosition() {
    if (!calWin) return;
    var loc = getLoc(calTarget) || defaultLoc(calTarget);
    var left = Math.max(0, Math.min(device.width - CAL_BOX_SIZE, loc.x - CAL_BOX_SIZE / 2));
    var top = Math.max(0, Math.min(device.height - CAL_BOX_SIZE - 130, loc.y - CAL_BOX_SIZE / 2));
    calWin.setPosition(left, top);
    if (calLabel) {
        try { calLabel.setText("目标: " + targetName(calTarget)); } catch (e) {}
    }
}

function makeDraggable(w, view, windowW, windowH) {
    var px = 0, py = 0, wx = 0, wy = 0;
    view.setOnTouchListener(function (v, ev) {
        switch (ev.getAction()) {
            case ev.ACTION_DOWN:
                px = ev.getRawX(); py = ev.getRawY();
                wx = w.getX(); wy = w.getY();
                return true;
            case ev.ACTION_MOVE:
                var nx = wx + (ev.getRawX() - px);
                var ny = wy + (ev.getRawY() - py);
                if (nx < 0) nx = 0;
                if (ny < 0) ny = 0;
                if (nx + windowW > device.width) nx = device.width - windowW;
                if (ny + windowH > device.height) ny = device.height - windowH;
                w.setPosition(nx, ny);
                return true;
        }
        return true;
    });
}

function enterCalibrationMode() {
    isCalibrating = true;
    paused = true;
    if (calWin) {
        updateCalBoxPosition();
        try { calWin.setVisible(true); } catch (e) {}
        return;
    }

    calWin = floaty.rawWindow(
        '<vertical bg="#DD222222">' +
        '  <frame id="box" w="' + CAL_BOX_SIZE + '" h="' + CAL_BOX_SIZE + '" bg="#55FF0000">' +
        '    <text text="＋" textColor="#FFFF00" textSize="24sp" gravity="center"/>' +
        '  </frame>' +
        '  <text id="label" w="220" h="42" textColor="#FFFFFF" textSize="12sp" bg="#AA000000"/>' +
        '  <horizontal>' +
        '    <button id="bChest" text="宝箱" w="58" h="38"/>' +
        '    <button id="bPopup" text="橙色钮" w="68" h="38"/>' +
        '    <button id="bClose" text="关闭X" w="64" h="38"/>' +
        '  </horizontal>' +
        '  <horizontal>' +
        '    <button id="bLock" text="锁定保存" w="92" h="38"/>' +
        '    <button id="bRedo" text="重新定位" w="92" h="38"/>' +
        '    <button id="bDone" text="继续运行" w="92" h="38"/>' +
        '  </horizontal>' +
        '</vertical>'
    );
    calWin.setTouchable(true);
    calBox = calWin.box;
    calLabel = calWin.label;
    makeDraggable(calWin, calBox, CAL_BOX_SIZE, CAL_BOX_SIZE);
    updateCalBoxPosition();

    calWin.bChest.click(function () { calTarget = "chest"; updateCalBoxPosition(); });
    calWin.bPopup.click(function () { calTarget = "popup"; updateCalBoxPosition(); });
    calWin.bClose.click(function () { calTarget = "close"; updateCalBoxPosition(); });

    calWin.bLock.click(function () {
        var x = Math.round(calWin.getX() + CAL_BOX_SIZE / 2);
        var y = Math.round(calWin.getY() + CAL_BOX_SIZE / 2);
        saveLoc(calTarget, x, y);
        log("已保存 " + targetName(calTarget) + " -> (" + x + "," + y + ")");
        toast("已保存");
    });

    calWin.bRedo.click(function () {
        clearLoc(calTarget);
        var def = defaultLoc(calTarget);
        var left = Math.max(0, Math.min(device.width - CAL_BOX_SIZE, def.x - CAL_BOX_SIZE / 2));
        var top = Math.max(0, Math.min(device.height - CAL_BOX_SIZE - 130, def.y - CAL_BOX_SIZE / 2));
        calWin.setPosition(left, top);
        toast("已重置");
    });

    calWin.bDone.click(function () {
        isCalibrating = false;
        paused = false;
        try { calWin.setVisible(false); } catch (e) {}
        toast("继续运行");
    });
}

// ================================================================
// 主页面 / 宝箱 / 弹窗识别
// ================================================================

function findChest() {
    var candidates = [];
    function inBlacklist(lab) {
        for (var i = 0; i < CHEST_BLACKLIST.length; i++) {
            if (lab.indexOf(CHEST_BLACKLIST[i]) >= 0) return true;
        }
        return false;
    }
    function add(node, priority) {
        if (!isVisible(node)) return;
        var lab = labelOf(node);
        if (inBlacklist(lab) || lab.indexOf("冷却") >= 0) return;
        var bd = boundsOf(node);
        candidates.push({
            node: node, priority: priority, lab: lab,
            cx: bd.centerX(), cy: bd.centerY(),
            isRight: bd.centerX() > device.width * 0.55
        });
    }
    var l1 = textContains("开宝箱领时长").find();
    for (var i = 0; i < l1.length; i++) add(l1[i], 1000);
    var l2 = textContains("开宝箱").find();
    for (var j = 0; j < l2.length; j++) add(l2[j], 800);
    var d3 = descContains("宝箱").find();
    for (var k = 0; k < d3.length; k++) add(d3[k], 600);
    if (candidates.length === 0) return null;
    candidates.sort(function (a, b) {
        if (a.priority !== b.priority) return b.priority - a.priority;
        if (a.isRight !== b.isRight) return a.isRight ? -1 : 1;
        return b.cx - a.cx;
    });
    return candidates[0].node;
}

function findWatchVideoButton() {
    var blacklist = ["开宝箱", "做任务", "饭点", "去领取", "解锁", "已达", "上限", "提前", "剩余"];
    function ok(n) {
        if (!isVisible(n)) return false;
        var lab = labelOf(n);
        for (var i = 0; i < blacklist.length; i++) {
            if (lab.indexOf(blacklist[i]) >= 0) return false;
        }
        return true;
    }
    var l1 = textContains("看视频").find();
    for (var i = 0; i < l1.length; i++) {
        var lab = labelOf(l1[i]);
        if (ok(l1[i]) && /再得|最高|分|时长/.test(lab)) return l1[i];
    }
    for (var j = 0; j < l1.length; j++) {
        if (ok(l1[j])) return l1[j];
    }
    return null;
}

function findRewardButton() {
    function bad(lab) {
        for (var i = 0; i < REWARD_BLACKLIST.length; i++) {
            if (lab.indexOf(REWARD_BLACKLIST[i]) >= 0) return true;
        }
        return false;
    }
    for (var i = 0; i < REWARD_EXACT_TEXTS.length; i++) {
        var t = REWARD_EXACT_TEXTS[i];
        var n = text(t).findOnce();
        if (isVisible(n) && !bad(labelOf(n))) return n;
        var d = desc(t).findOnce();
        if (isVisible(d) && !bad(labelOf(d))) return d;
    }
    return null;
}

function findCongratsText() {
    var p = [/恭喜.*获得/, /恭喜.*获取/, /恭喜.*奖励/, /宝箱奖励/];
    for (var i = 0; i < p.length; i++) {
        var n = textMatches(p[i]).findOnce();
        if (isVisible(n)) return n;
    }
    return null;
}

function detectPreAdClaimScreen() {
    var watch = findWatchVideoButton();
    var congrats = findCongratsText();
    var reward = findRewardButton();
    if (watch) return { ok: true, type: "popup_watch", node: watch };
    if (congrats) return { ok: true, type: "popup_congrats", node: congrats };
    if (reward) return { ok: true, type: "claim_reward", node: reward };
    return { ok: false };
}

function isMainChestScreen() {
    return findChest() !== null;
}

// ================================================================
// 倒计时识别基础工具
// ================================================================

function isPureSecondsText(t) {
    return /^\s*\d+\s*秒\s*$/.test((t || "").trim());
}

function parseFirstInt(t) {
    var m = /(\d{1,3})/.exec(t || "");
    return m ? parseInt(m[1], 10) : -1;
}

function findLeftSecondsForLog() {
    var list = textMatches(/^\s*\d{1,3}\s*秒\s*$/).find();
    var bestNode = null;
    var bestLeft = 999999;
    for (var i = 0; i < list.length; i++) {
        var n = list[i];
        if (!isVisible(n)) continue;
        var b = boundsOf(n);
        if (!b) continue;
        if (b.left < bestLeft) {
            bestLeft = b.left;
            bestNode = n;
        }
    }
    if (!bestNode) return -1;
    return parseFirstInt(labelOf(bestNode));
}

// ================================================================
// 无障碍通道：右侧语义锚点 + 数字归属绑定
// ================================================================

function findRightAnchorNode() {
    var rawList = [];
    var a = textContains("可领").find();
    for (var i = 0; i < a.length; i++) rawList.push(a[i]);
    var b = textContains("听书时长").find();
    for (var j = 0; j < b.length; j++) rawList.push(b[j]);
    var c = descContains("可领").find();
    for (var k = 0; k < c.length; k++) rawList.push(c[k]);

    var candidates = [];
    var seen = {};
    var topLimit = device.height * 0.25;

    for (var p = 0; p < rawList.length; p++) {
        var n = rawList[p];
        if (!isVisible(n)) continue;
        var bd = boundsOf(n);
        if (!bd) continue;
        if (bd.top > topLimit) continue;

        var lab = labelOf(n);
        if (!lab) continue;
        if (isPureSecondsText(lab)) continue;
        if (lab.indexOf("提前攒") >= 0) continue;
        if (lab.indexOf("已达") >= 0) continue;
        if (lab.indexOf("最高") >= 0) continue;
        if (lab.indexOf("开宝箱") >= 0) continue;

        var key = lab + "|" + bd.left + "|" + bd.top;
        if (seen[key]) continue;
        seen[key] = true;
        candidates.push({ node: n, bounds: bd, label: lab });
    }

    if (candidates.length === 0) return null;
    candidates.sort(function (x, y) {
        return y.bounds.left - x.bounds.left; // 最靠右
    });
    return candidates[0].node;
}

function findBoundNumberNearAnchor(anchorNode, anchorBounds) {
    var nums = textMatches(/^\s*\d{1,3}\s*$/).find();
    var bestVal = -1;
    var bestDist = 999999;

    for (var i = 0; i < nums.length; i++) {
        var n = nums[i];
        if (!isVisible(n)) continue;
        var bd = boundsOf(n);
        if (!bd) continue;

        var dx = anchorBounds.left - bd.right;
        if (dx < 0) continue;
        if (dx > CD_CFG.NEAR_RADIUS_PX) continue;
        if (Math.abs(bd.centerY() - anchorBounds.centerY()) >= CD_CFG.ROW_DIFF_PX) continue;

        if (dx < bestDist) {
            bestDist = dx;
            bestVal = parseInt((n.text() || "").trim(), 10);
        }
    }
    return bestVal;
}

function parseRightAnchorNode(node) {
    var raw = labelOf(node);
    var bd = boundsOf(node);
    if (!raw || !bd) return { state: "none", rightText: "", rightSec: -1 };

    if (isPureSecondsText(raw)) {
        return { state: "none", rightText: raw, rightSec: -1, reason: "纯秒黑名单" };
    }

    var m = /(\d{1,3})\s*秒/.exec(raw);
    if (m) {
        return {
            state: "counting",
            rightText: raw,
            rightSec: parseInt(m[1], 10),
            rightNode: node
        };
    }

    var nearSec = findBoundNumberNearAnchor(node, bd);
    if (nearSec >= 0) {
        return {
            state: "counting",
            rightText: raw,
            rightSec: nearSec,
            rightNode: node,
            numberBound: true
        };
    }

    if (/秒\s*后|后可领|后可关|后可跳/.test(raw)) {
        return { state: "parse_failed", rightText: raw, rightSec: -1, reason: "数字未绑定" };
    }

    if (/可领|领取/.test(raw)) {
        return { state: "ready", rightText: raw, rightSec: -1, rightNode: node };
    }

    return { state: "parse_failed", rightText: raw, rightSec: -1, reason: "未满足就绪条件" };
}

// ================================================================
// OCR 双通道降级（顶部区域，每 800ms）
// ================================================================

var OCR_CAPTURE_READY = false;
var OCR_MODULE_WARNED = false;

function ensureOcrCapture() {
    if (OCR_CAPTURE_READY) return true;
    try {
        var ok = images.requestScreenCapture();
        if (ok) {
            sleep(800);
            OCR_CAPTURE_READY = true;
            return true;
        }
    } catch (e) {}
    return false;
}

function normalizeOcrBounds(b) {
    if (!b) return null;
    try {
        if (typeof b.left !== "undefined") {
            return {
                left: b.left, top: b.top, right: b.right, bottom: b.bottom,
                cx: Math.floor((b.left + b.right) / 2),
                cy: Math.floor((b.top + b.bottom) / 2)
            };
        }
        if (typeof b.centerX === "function") {
            return {
                left: b.left, top: b.top, right: b.right, bottom: b.bottom,
                cx: b.centerX(), cy: b.centerY()
            };
        }
    } catch (e) {}
    return null;
}

function normalizeOcrResult(res) {
    var out = { text: "", items: [] };
    if (!res) return out;
    if (typeof res === "string") {
        out.text = res;
        return out;
    }
    var parts = [];
    if (Object.prototype.toString.call(res) === "[object Array]") {
        for (var i = 0; i < res.length; i++) {
            var it = res[i];
            if (typeof it === "string") {
                parts.push(it);
            } else if (it) {
                var tx = it.text || it.label || it.value || "";
                if (tx) parts.push(tx);
                var bd = normalizeOcrBounds(it.bounds || it.rect || it);
                if (tx && bd) out.items.push({ text: tx, bounds: bd });
            }
        }
        out.text = parts.join("\n");
        return out;
    }
    if (typeof res === "object") {
        if (res.text) parts.push(res.text);
        var bd2 = normalizeOcrBounds(res.bounds || res.rect);
        if (res.text && bd2) out.items.push({ text: res.text, bounds: bd2 });
        if (res.words && Object.prototype.toString.call(res.words) === "[object Array]") {
            for (var j = 0; j < res.words.length; j++) {
                var w = res.words[j];
                if (w && w.text) {
                    parts.push(w.text);
                    var wb = normalizeOcrBounds(w.bounds || w.rect || w);
                    if (wb) out.items.push({ text: w.text, bounds: wb });
                }
            }
        }
        out.text = parts.join("\n");
        return out;
    }
    return out;
}

function callOcrModule(img) {
    try {
        if (typeof ocr !== "undefined" && ocr && typeof ocr.recognizeText === "function") {
            return normalizeOcrResult(ocr.recognizeText(img));
        }
    } catch (e) {}
    try {
        if (typeof $ocr !== "undefined" && $ocr && typeof $ocr.recognizeText === "function") {
            return normalizeOcrResult($ocr.recognizeText(img));
        }
    } catch (e) {}
    try {
        if (typeof gmlkit !== "undefined" && gmlkit && typeof gmlkit.ocr === "function") {
            return normalizeOcrResult(gmlkit.ocr(img, "zh"));
        }
    } catch (e) {}
    if (!OCR_MODULE_WARNED) {
        OCR_MODULE_WARNED = true;
        log("[OCR] 模块不可用，降级为仅无障碍通道");
    }
    return null;
}

function ocrRecognizeTop() {
    if (!ensureOcrCapture()) return null;
    var full = null, crop = null;
    try {
        try { full = captureScreen(); } catch (e) { full = null; }
        if (!full) return null;
        var topH = Math.round(full.getHeight() * 0.18);
        try { crop = images.clip(full, 0, 0, full.getWidth(), topH); } catch (e) { crop = null; }
        if (!crop) return null;
        return callOcrModule(crop);
    } finally {
        try { if (crop) crop.recycle(); } catch (e) {}
        try { if (full) full.recycle(); } catch (e) {}
    }
}

function leftSecondsFromOcrText(text) {
    if (!text) return -1;
    var tokens = text.split(/[\s|｜]+/);
    for (var i = 0; i < tokens.length; i++) {
        if (isPureSecondsText(tokens[i])) return parseFirstInt(tokens[i]);
    }
    return -1;
}

function parseRightFromOcrText(text) {
    if (!text) return { state: "none", rightText: "", rightSec: -1 };

    var lines = text.split(/\r?\n/);
    var targetLine = "";
    for (var i = 0; i < lines.length; i++) {
        var ln = lines[i];
        if (!ln) continue;
        if (ln.indexOf("提前攒") >= 0) continue;
        if (ln.indexOf("可领") >= 0 || ln.indexOf("听书时长") >= 0) {
            targetLine = ln;
        }
    }
    if (!targetLine) return { state: "none", rightText: "", rightSec: -1 };

    var segs = targetLine.split(/[|｜]/);
    var rightSeg = "";
    for (var s = 0; s < segs.length; s++) {
        var sg = (segs[s] || "").trim();
        if (!sg) continue;
        if (sg.indexOf("可领") >= 0 || sg.indexOf("听书时长") >= 0) {
            rightSeg = sg;
        }
    }

    if (rightSeg) {
        var m = /(\d{1,3})\s*秒/.exec(rightSeg);
        if (m) {
            return { state: "counting", rightText: rightSeg, rightSec: parseInt(m[1], 10) };
        }
        if (/秒\s*后|后可领|后可关|后可跳/.test(rightSeg)) {
            return { state: "parse_failed", rightText: rightSeg, rightSec: -1, reason: "OCR数字未绑定" };
        }
        if (/可领|领取/.test(rightSeg)) {
            return { state: "ready", rightText: rightSeg, rightSec: -1 };
        }
        return { state: "parse_failed", rightText: rightSeg, rightSec: -1 };
    }

    var regAfter = /(\d{1,3})\s*秒\s*后\s*(?:可领|领取|听书时长)/g;
    var lastMatch = null;
    var mm;
    while ((mm = regAfter.exec(targetLine)) !== null) {
        lastMatch = mm;
    }
    if (lastMatch) {
        return { state: "counting", rightText: targetLine, rightSec: parseInt(lastMatch[1], 10) };
    }

    if (/\d{1,3}\s*秒/.test(targetLine)) {
        return { state: "parse_failed", rightText: targetLine, rightSec: -1, reason: "OCR整行含秒但无法绑定右侧" };
    }

    if (/可领|领取/.test(targetLine)) {
        return { state: "ready", rightText: targetLine, rightSec: -1 };
    }
    return { state: "parse_failed", rightText: targetLine, rightSec: -1 };
}

// ================================================================
// 单帧倒计时检测 + 每帧日志
// ================================================================

function logCountdownFrame(res) {
    var left = (res.leftSec >= 0 ? res.leftSec : "-");
    var rsec = (res.rightSec >= 0 ? res.rightSec : "-");
    log('[CD] src=' + (res.source || "-") +
        ' left=' + left +
        ' rightText="' + (res.rightText || "") + '"' +
        ' rightSec=' + rsec +
        ' state=' + (res.state || "none") +
        (res.reason ? " reason=" + res.reason : ""));
}

function detectCountdownFrame(now, ctx) {
    var leftSec = findLeftSecondsForLog();
    var anchor = findRightAnchorNode();
    var res = null;

    if (anchor) {
        res = parseRightAnchorNode(anchor);
        res.source = "ax";
        res.leftSec = leftSec;

        if (res.state === "parse_failed" &&
            now - ctx.lastOcrTs >= CD_CFG.OCR_INTERVAL_MS) {
            ctx.lastOcrTs = now;
            var ocrRes = ocrRecognizeTop();
            if (ocrRes && ocrRes.text) {
                var parsed = parseRightFromOcrText(ocrRes.text);
                if (parsed.state !== "none") {
                    parsed.source = "ocr";
                    parsed.leftSec = leftSecondsFromOcrText(ocrRes.text);
                    if (parsed.leftSec < 0) parsed.leftSec = leftSec;
                    res = parsed;
                }
            }
        }
    } else {
        if (now - ctx.lastOcrTs >= CD_CFG.OCR_INTERVAL_MS) {
            ctx.lastOcrTs = now;
            var ocr = ocrRecognizeTop();
            if (ocr && ocr.text) {
                var parsed2 = parseRightFromOcrText(ocr.text);
                parsed2.source = "ocr";
                parsed2.leftSec = leftSecondsFromOcrText(ocr.text);
                ctx.lastOcrResult = parsed2;
                res = parsed2;
            } else {
                ctx.lastOcrResult = {
                    source: "ocr", state: "none",
                    leftSec: -1, rightText: "", rightSec: -1
                };
                res = ctx.lastOcrResult;
            }
        } else if (ctx.lastOcrResult) {
            res = ctx.lastOcrResult;
            res.source = "ocr";
        } else {
            res = { source: "ocr", state: "none", leftSec: -1, rightText: "", rightSec: -1 };
        }
    }

    if (!res) {
        res = { source: anchor ? "ax" : "ocr", state: "none", leftSec: leftSec, rightText: "", rightSec: -1 };
    }
    if (res.leftSec === undefined || res.leftSec < 0) res.leftSec = leftSec;

    logCountdownFrame(res);
    return res;
}

// ================================================================
// 关闭 × 四级定位
// ================================================================

function findCloseByAX() {
    var raw = [];
    var a = textMatches(/.*(关闭|跳过|×|✕|X).*/).find();
    for (var i = 0; i < a.length; i++) raw.push(a[i]);
    var b = descMatches(/.*(关闭|跳过|×|✕|X).*/).find();
    for (var j = 0; j < b.length; j++) raw.push(b[j]);

    var best = null;
    var topLimit = device.height * 0.35;
    for (var k = 0; k < raw.length; k++) {
        var n = raw[k];
        if (!isVisible(n)) continue;
        var bd = boundsOf(n);
        if (!bd) continue;
        if (bd.top > topLimit) continue;
        if (!best ||
            bd.top < best.bd.top ||
            (bd.top === best.bd.top && bd.left > best.bd.left)) {
            best = { node: n, bd: bd, label: labelOf(n) };
        }
    }
    if (!best) return null;
    return { x: best.bd.centerX(), y: best.bd.centerY(), level: "ax", label: best.label };
}

function findCloseByOCR() {
    var ocr = ocrRecognizeTop();
    if (!ocr) return null;

    var best = null;
    for (var i = 0; i < ocr.items.length; i++) {
        var it = ocr.items[i];
        if (!it || !it.text || !it.bounds) continue;
        if (!/(关闭|跳过|×|✕|X)/.test(it.text)) continue;
        var b = it.bounds;
        if (!best || b.cy < best.b.cy || (b.cy === best.b.cy && b.cx > best.b.cx)) {
            best = { it: it, b: b };
        }
    }
    if (best) {
        return { x: best.b.cx, y: best.b.cy, level: "ocr", label: best.it.text };
    }

    if (/(关闭|跳过|×|✕|X)/.test(ocr.text || "")) {
        log("[CLOSE] OCR命中关闭文本但无坐标，降级下一级");
    }
    return null;
}

function findCloseByCalibration() {
    var loc = getLoc("close");
    if (loc) return { x: loc.x, y: loc.y, level: "calib" };

    try {
        if (store.contains("x") && store.contains("y")) {
            return {
                x: parseFloat(store.get("x")),
                y: parseFloat(store.get("y")),
                level: "calib-old"
            };
        }
    } catch (e) {}
    return null;
}

function findCloseByRatio() {
    var pt = getFixedClosePoint();
    return { x: pt.x, y: pt.y, level: "ratio" };
}

function waitAfterCloseClick(waitMs) {
    var start = Date.now();
    while (Date.now() - start < waitMs) {
        if (isCalibrating || paused) return false;

        var pre = detectPreAdClaimScreen();
        if (pre && pre.ok) {
            log("[CLOSE] 点测成功：回到领取界面 " + pre.type);
            return true;
        }
        if (isMainChestScreen()) {
            log("[CLOSE] 点测成功：回到主宝箱页");
            return true;
        }
        sleep(250);
    }
    return false;
}

function tryCloseAdFourLevels() {
    var levels = [
        { name: "ax", fn: findCloseByAX },
        { name: "ocr", fn: findCloseByOCR },
        { name: "calib", fn: findCloseByCalibration },
        { name: "ratio", fn: findCloseByRatio }
    ];

    for (var attempt = 0; attempt < CD_CFG.MAX_CLOSE_TRIES; attempt++) {
        if (isCalibrating || paused) return false;

        for (var i = 0; i < levels.length; i++) {
            var pt = null;
            try { pt = levels[i].fn(); } catch (e) { pt = null; }
            if (!pt) continue;

            log("[CLOSE] level=" + levels[i].name +
                " 点击 (" + Math.round(pt.x) + "," + Math.round(pt.y) + ")" +
                (pt.label ? " label=" + pt.label : ""));

            tapAt(pt.x, pt.y);
            if (waitAfterCloseClick(CD_CFG.CLOSE_VERIFY_MS)) {
                return true;
            }
        }
    }
    log("[CLOSE] 四级定位多次尝试仍未确认回到主页面");
    return false;
}

// ================================================================
// 广告状态机
// ================================================================

function createAdContext() {
    return {
        startTs: 0,
        lastSampleTs: 0,
        lastOcrTs: 0,
        lastOcrResult: null,

        everSeenRight: false,
        readyConfirmCount: 0,
        firstReadyTs: 0,
        disappearCount: 0,
        zeroStableFrames: 0,
        lastRightText: ""
    };
}

function resetAdContext(ctx) {
    ctx.startTs = 0;
    ctx.lastSampleTs = 0;
    ctx.lastOcrTs = 0;
    ctx.lastOcrResult = null;

    ctx.everSeenRight = false;
    ctx.readyConfirmCount = 0;
    ctx.firstReadyTs = 0;
    ctx.disappearCount = 0;
    ctx.zeroStableFrames = 0;
    ctx.lastRightText = "";
}

function confirmReadyState(now, ctx, why) {
    if (ctx.readyConfirmCount === 0) ctx.firstReadyTs = now;
    ctx.readyConfirmCount++;

    var interval = now - ctx.firstReadyTs;
    log("[CLOSE] ready确认 " + ctx.readyConfirmCount + "/" +
        CD_CFG.READY_CONFIRM_COUNT + " why=" + why +
        " interval=" + interval + "ms");

    if (ctx.readyConfirmCount >= CD_CFG.READY_CONFIRM_COUNT &&
        interval >= CD_CFG.READY_CONFIRM_INTERVAL_MS) {
        return true;
    }
    return false;
}

function processAdPlaying(now, ctx) {
    if (!inVideo) return false;

    if (now - ctx.startTs > CD_CFG.MIN_AD_VERIFY_MS) {
        var pre = detectPreAdClaimScreen();
        if (pre && pre.ok) {
            log("[AD] 广告自然结束，回到领取界面: " + pre.type);
            inVideo = false;
            resetAdContext(ctx);
            try { device.setMusicVolume(3); } catch (e) {}
            return true;
        }
    }

    if (now - ctx.lastSampleTs >= CD_CFG.SAMPLE_MS) {
        ctx.lastSampleTs = now;

        var res = detectCountdownFrame(now, ctx);
        var shouldClose = false;
        var closeReason = "";

        if (res.state === "counting") {
            ctx.everSeenRight = true;
            ctx.disappearCount = 0;
            ctx.readyConfirmCount = 0;
            ctx.firstReadyTs = 0;

            if (res.rightSec === 0) {
                if (res.rightText === ctx.lastRightText) {
                    ctx.zeroStableFrames++;
                } else {
                    ctx.zeroStableFrames = 0;
                }
                if (ctx.zeroStableFrames >= 5) {
                    if (confirmReadyState(now, ctx, "zero-stable")) {
                        shouldClose = true;
                        closeReason = "右侧归零稳定5帧";
                    }
                }
            } else {
                ctx.zeroStableFrames = 0;
            }

            ctx.lastRightText = res.rightText;

        } else if (res.state === "ready") {
            ctx.everSeenRight = true;
            ctx.disappearCount = 0;
            ctx.zeroStableFrames = 0;

            if (confirmReadyState(now, ctx, "ready-text")) {
                shouldClose = true;
                closeReason = "右侧就绪连续确认";
            }
            ctx.lastRightText = res.rightText;

        } else if (res.state === "none") {
            ctx.readyConfirmCount = 0;
            ctx.firstReadyTs = 0;
            ctx.zeroStableFrames = 0;

            if (ctx.everSeenRight) {
                ctx.disappearCount++;
                if (ctx.disappearCount >= CD_CFG.RIGHT_DISAPPEAR_LIMIT) {
                    shouldClose = true;
                    closeReason = "右侧节点连续消失3次";
                }
            } else {
                ctx.disappearCount = 0;
            }

        } else {
            ctx.readyConfirmCount = 0;
            ctx.firstReadyTs = 0;
            ctx.zeroStableFrames = 0;
        }

        if (!shouldClose && !ctx.everSeenRight &&
            now - ctx.startTs > CD_CFG.FALLBACK_NO_HINT_MS) {
            shouldClose = true;
            closeReason = "35s未识别到右侧提示兜底";
        }

        if (!shouldClose && now - ctx.startTs > CD_CFG.TOTAL_TIMEOUT_MS) {
            shouldClose = true;
            closeReason = "总超时180s";
        }

        if (shouldClose) {
            log("[CLOSE] 触发关闭 reason=" + closeReason);
            var ok = tryCloseAdFourLevels();
            if (ok) {
                inVideo = false;
                resetAdContext(ctx);
                try { device.setMusicVolume(3); } catch (e) {}
                log("[CLOSE] 关闭成功，回到主页面/领取界面");
            } else {
                log("[CLOSE] 未确认回到主页面，重置就绪确认后下帧重试");
                ctx.readyConfirmCount = 0;
                ctx.firstReadyTs = 0;
                ctx.disappearCount = 0;
            }
        }
    }

    return true;
}

// ================================================================
// 主循环
// ================================================================

function mainLoop() {
    log("=== v24 启动 ===");
    var pt = getFixedClosePoint();
    log("比例兜底关闭点 = (" + pt.x + "," + pt.y + ")");

    var adCtx = createAdContext();
    var lastActionTs = 0;
    var popupWaitSince = 0;
    var chestClickTs = 0;
    var cycle = 0;

    while (true) {
        if (isCalibrating || paused) {
            sleep(250);
            continue;
        }

        var now = Date.now();

        // 1. 广告播放中
        if (inVideo) {
            processAdPlaying(now, adCtx);
            sleep(150);
            continue;
        }

        // 2. 领取界面
        var preScreen = detectPreAdClaimScreen();
        if (preScreen.ok) {
            popupWaitSince = 0;

            if (preScreen.type === "popup_watch") {
                if (now - lastActionTs > 1800) {
                    log("② 点橙色按钮「" + labelOf(preScreen.node) + "」");
                    lastActionTs = now;
                    tapCenter(preScreen.node);
                    try { device.setMusicVolume(0); } catch (e) {}
                    sleep(1200);

                    var after = detectPreAdClaimScreen();
                    if (after.ok && after.type === "popup_watch") {
                        var loc = getLoc("popup");
                        if (loc) {
                            log("用校准橙色按钮位置 (" + loc.x + "," + loc.y + ")");
                            tapAt(loc.x, loc.y);
                            sleep(1200);
                        }
                    }

                    var after2 = detectPreAdClaimScreen();
                    if (!after2.ok || after2.type !== "popup_watch") {
                        inVideo = true;
                        resetAdContext(adCtx);
                        adCtx.startTs = Date.now();
                        log("=== 进入广告，开始语义锚点倒计时检测 ===");
                    }
                }
                sleep(POLL_MS);
                continue;
            }

            if (preScreen.type === "claim_reward") {
                if (now - lastActionTs > 1000) {
                    log("③ 点领取「" + labelOf(preScreen.node) + "」");
                    lastActionTs = now;
                    tapCenter(preScreen.node);
                    sleep(1000);
                }
                sleep(POLL_MS);
                continue;
            }

            if (preScreen.type === "popup_congrats") {
                if (popupWaitSince === 0) {
                    popupWaitSince = now;
                    log("弹窗恭喜文本，等橙色按钮...");
                }
                if (now - popupWaitSince > 1800 && now - lastActionTs > 1800) {
                    var locP = getLoc("popup");
                    if (locP) {
                        log("用校准位置点橙色按钮 (" + locP.x + "," + locP.y + ")");
                        lastActionTs = now;
                        tapAt(locP.x, locP.y);
                        try { device.setMusicVolume(0); } catch (e) {}
                        sleep(1200);
                        var afterP = detectPreAdClaimScreen();
                        if (!afterP.ok || afterP.type !== "popup_congrats") {
                            inVideo = true;
                            resetAdContext(adCtx);
                            adCtx.startTs = Date.now();
                        }
                    }
                }
                sleep(POLL_MS);
                continue;
            }
        }

        // 3. 主宝箱页
        var chest = findChest();
        if (chest) {
            if (now - lastActionTs > 2000) {
                log("① 点右侧宝箱「" + labelOf(chest) + "」");
                lastActionTs = now;
                chestClickTs = now;
                tapCenter(chest);
                sleep(1200);
            }
            sleep(POLL_MS);
            continue;
        }

        var title = textContains("提前攒听书时长").findOnce();
        if (isVisible(title)) {
            if (now - lastActionTs > 2500) {
                var locC = getLoc("chest");
                if (locC) {
                    log("① 用校准宝箱位置点 (" + locC.x + "," + locC.y + ")");
                    lastActionTs = now;
                    chestClickTs = now;
                    tapAt(locC.x, locC.y);
                    sleep(1200);
                }
            }
            sleep(POLL_MS);
            continue;
        }

        if (chestClickTs > 0 && now - chestClickTs > 1500 && now - chestClickTs < 6000 &&
            now - lastActionTs > 1500) {
            var locP2 = getLoc("popup");
            if (locP2) {
                log("② 宝箱后兜底点校准橙色按钮 (" + locP2.x + "," + locP2.y + ")");
                lastActionTs = now;
                tapAt(locP2.x, locP2.y);
                sleep(1200);
                inVideo = true;
                resetAdContext(adCtx);
                adCtx.startTs = Date.now();
                chestClickTs = 0;
                continue;
            }
        }

        sleep(POLL_MS);
    }
}

// ================================================================
// 启动
// ================================================================

showMainButtons();
threads.start(function () {
    try {
        mainLoop();
    } catch (e) {
        log("主循环异常: " + e);
    }
});