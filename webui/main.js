// NagatoPix main / 主逻辑
// Requires i18n.js loaded first / 需先加载 i18n.js

// ============ Global state / 全局状态 ============
const filterSets = {
    "ranking-tag-cloud": new Set(),
    "udetail-tag-cloud": new Set(),
    "follow-tag-cloud": new Set(),
    "follow-author-cloud": new Set(),
    "search-tag-all-cloud": new Set(),
    "recommend-tag-cloud": new Set(),
};
let hasRestoredUiState = false;
let hasInitialRouteApplied = false;
let parsedBookmarkUrls = [];
let rankingItems = [],
    rankingItemsAll = [];
let rankingShownMode = "";
let rankingShownDate = "";
let recommendItemsAll = [];
let searchIllustItems = [],
    searchIllustItemsRaw = [];
let searchNovelItems = [],
    searchNovelItemsRaw = [];
let searchActivePane = "illust";
let searchCurrentTag = "";
let searchTotal = 0;
let searchNovelTotal = 0;
let searchRelatedTags = [];
let searchTagPixpedia = null;
let searchDataKey = "";
let ivCaptionId = "";
let ivCommentId = "";

function computeSearchKey(tag, target, sort, page, pages, mode) {
    return [
        tag || "",
        target || "exact_match_for_tags",
        sort || "date_desc",
        page || 1,
        pages || 1,
        mode || "illust",
    ].join("|");
}
let userSearchItems = [];
let recommendItems = [],
    followItems = [],
    followItemsAll = [];
let userDetailItems = [],
    userDetailAllItems = [];
let followingItems = [];
let userDetailUid = null;
let currentUserDetail = null;
let currentAccounts = [];
let currentAccountProfile = null;
let followCurrentOffset = 0;
let followBatchSize = 300;
let isConnected = false;
let queueItems = [];
let userDetailNovelAll = [];
let userDetailNovel = [];
let userDetailActivePane = "illust";
let dlItemsExpanded = false;
let logicalCpuCount = 4;
let lastQueueState = {
    queue: 0,
    failed: 0,
    processed: 0,
    running: false,
    stopping: false,
    retryPass: 0,
    maxRetry: 3,
};
const lastCheckedIdx = {};

// Illust viewer state / 查看模态框状态
let ivState = {
    containerId: null,
    items: null,
    idx: -1,
    pages: [],
    pageIdx: 0,
};
let ivPendingIllustId = "";

let nvState = {
    novel: null,
    prev: null,
    next: null,
    seriesId: null,
    seriesTitle: "",
};
let nsState = {
    seriesId: null,
    items: [],
    currentId: null,
};

const tableItemGetters = {
    "ranking-list": () => rankingItems,
    "search-list-illust": () => searchIllustItems,
    "search-list-novel": () => searchNovelItems,
    "recommend-list": () => recommendItems,
    "follow-list": () => followItems,
    "user-detail-list": () => userDetailItems,
    "user-detail-novel-list": () => userDetailNovel,
    "following-list": () => followingItems,
    "account-bookmarks": () =>
        currentAccountProfile ? currentAccountProfile.bookmarks || [] : [],
};

const TAB_TO_ROUTE = {
    recommend: "recommended",
    follow: "followed_new",
    ranking: "ranking",
    search: "search",
    download: "downloads",
    account: "accounts",
    settings: "settings",
};
const ROUTE_TO_TAB = {
    recommended: "recommend",
    followed_new: "follow",
    ranking: "ranking",
    search: "search",
    downloads: "download",
    accounts: "account",
    settings: "settings",
    users: "user-detail",
};

let _lastAppliedRouteKey = "";

// ============ WebSocket ============
let ws = null;
let reconnectTimer = null;

function connect() {
    if (
        ws &&
        (ws.readyState === WebSocket.OPEN ||
            ws.readyState === WebSocket.CONNECTING)
    ) {
        return;
    }
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    ws = new WebSocket(proto + "//" + location.host + "/ws");
    ws.onopen = () => {
        isConnected = true;
        document.getElementById("conn-status").className = "status-dot online";
        document.getElementById("conn-text").textContent = t("connected");
        send({ cmd: "set_language", lang: currentLang });
    };
    ws.onclose = () => {
        isConnected = false;
        document.getElementById("conn-status").className = "status-dot offline";
        document.getElementById("conn-text").textContent = t("disconnected");
        if (reconnectTimer) clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(connect, 2000);
    };
    ws.onerror = () => {};
    ws.onmessage = (ev) => {
        let msg;
        try {
            msg = JSON.parse(ev.data);
        } catch (e) {
            console.error("WS JSON parse failed:", e);
            return;
        }
        if (msg.type === "search_result") {
            console.log(
                "SEARCH_RESULT received:",
                "illust=",
                (msg.items || []).length,
                "novel=",
                (msg.novel_items || []).length,
                "tag=",
                msg.tag,
            );
        }
        try {
            handleMessage(msg);
        } catch (e) {
            console.error("WS HANDLE ERROR on type=" + msg.type, e);
        }
    };
}

function send(obj) {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
    else toast(t("toast_no_connection"), "error");
}
// ============ HashLink Routing ============
function parseHash() {
    const raw = location.hash.slice(1);
    if (!raw || raw === "/")
        return { route: "recommended", params: {}, uid: null };
    const parts = raw.split("/").filter((p) => p !== "");
    const route = parts[0];
    if (route === "users") {
        const uid = parseInt(parts[1]) || null;
        return { route, params: {}, uid };
    }
    const params = {};
    if (parts.length > 1) {
        parts
            .slice(1)
            .join("/")
            .split("&")
            .forEach((p) => {
                if (!p) return;
                const eq = p.indexOf("=");
                if (eq < 0) params[decodeURIComponent(p)] = "";
                else
                    params[decodeURIComponent(p.slice(0, eq))] =
                        decodeURIComponent(p.slice(eq + 1));
            });
    }
    return { route, params, uid: null };
}

function buildHash(route, params = {}, uid = null) {
    if (route === "users") return uid ? `#users/${uid}/` : "#users/";
    const entries = Object.entries(params)
        .filter(([_, v]) => v !== undefined && v !== null && v !== "")
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`);
    return `#${route}/` + (entries.length ? entries.join("&") : "");
}

function setRoute(route, params = {}, uid = null) {
    const newHash = buildHash(route, params, uid);
    if (location.hash === newHash) {
        applyRouteFromHash();
    } else {
        history.pushState(null, "", newHash);
        applyRouteFromHash();
    }
}
function applyRouteFromHash() {
    const { route, params, uid } = parseHash();
    const tab = ROUTE_TO_TAB[route] || "recommend";

    // 切 DOM
    document
        .querySelectorAll("nav button")
        .forEach((b) => b.classList.remove("active"));
    document
        .querySelectorAll(".tab")
        .forEach((t) => t.classList.remove("active"));
    const navBtn = document.querySelector(`nav button[data-tab="${tab}"]`);
    if (navBtn) navBtn.classList.add("active");
    document.getElementById("tab-" + tab)?.classList.add("active");
    applyUserBgVisibility();
    updateSelectionCount();

    // 参数去重
    const key = `${route}|${JSON.stringify(params)}|${uid || ""}`;
    if (key === _lastAppliedRouteKey) return;
    _lastAppliedRouteKey = key;

    // 通知后端读取会话
    const pagesWithState = [
        "recommended",
        "followed_new",
        "ranking",
        "search",
        "users",
    ];
    if (pagesWithState.includes(route)) {
        send({ cmd: "get_ui_state" });
    }

    // 分发到页面逻辑
    if (route === "recommended") onRouteRecommend(params);
    else if (route === "followed_new") onRouteFollow(params);
    else if (route === "ranking") onRouteRanking(params);
    else if (route === "search") onRouteSearch(params);
    else if (route === "users") onRouteUsers(uid);
    else if (route === "accounts") {
        loadAccount(false);
        loadAccountLists();
    }
}

window.addEventListener("hashchange", applyRouteFromHash);

function ensureHash() {
    if (!location.hash || location.hash === "#") {
        history.replaceState(null, "", "#recommended/");
    }
    applyRouteFromHash();
}
// ============ Message handling ============
function handleMessage(msg) {
    switch (msg.type) {
        case "init":
            if (msg.cpu_count) logicalCpuCount = msg.cpu_count;
            fillConfig(msg.config);
            updateQueueStatus(msg);
            setEl(
                "dl-threads",
                (el) => (el.max = String(Math.max(1, logicalCpuCount))),
            );
            setEl(
                "cfg-download.parallel_workers",
                (el) => (el.max = String(Math.max(1, logicalCpuCount))),
            );
            if (msg.config.theme) applyTheme(msg.config.theme);
            if (msg.ui_state && !hasRestoredUiState) {
                restoreUiState(msg.ui_state);
                hasRestoredUiState = true;
            }
            if (msg.items) {
                queueItems = msg.items;
                updateQueueItemsCount();
                refreshQueueSummary();
                if (dlItemsExpanded) renderQueueItems();
            }
            if (!hasInitialRouteApplied) {
                hasInitialRouteApplied = true;
                _lastAppliedRouteKey = "";
                ensureHash();
            }
            break;

        case "queue_status":
            updateQueueStatus(msg);
            break;
        case "queue_saved":
            toast(t("toast_queue_saved"), "success");
            break;
        case "queue_items":
            queueItems = msg.items || [];
            updateQueueItemsCount();
            refreshQueueSummary();
            if (dlItemsExpanded) scheduleQueueItemsRender();
            break;

        case "search_result":
            renderSearchResults(
                msg.items,
                msg.novel_items,
                msg.start_page,
                msg.pages,
                msg.total,
                msg.related_tags,
                msg.tag,
                msg.mode,
                msg.novel_total,
                msg.tag_pixpedia,
            );
            break;
        case "illust_caption":
            if (ivCaptionId && String(msg.id) === String(ivCaptionId)) {
                applyIllustCaption(msg.caption, msg.caption_parts);
            }
            break;
        case "illust_comments":
            if (ivCommentId && String(msg.id) === String(ivCommentId)) {
                renderIvComments(msg);
            }
            break;
        case "comment_posted":
            handleCommentPosted(msg);
            break;
        case "illust_detail":
            if (
                ivPendingIllustId &&
                String(msg.id) === String(ivPendingIllustId) &&
                msg.item
            ) {
                ivPendingIllustId = "";
                openIllustViewerItems([msg.item], 0, "search-list-illust");
            }
            break;
        case "search_progress":
            setSearchLoading(
                t("status_search_progress", msg.page, msg.current, msg.total),
            );
            break;

        case "ranking_result":
            renderRankingResults(msg.items, msg.stats);
            break;
        case "ranking_progress":
            setRankingLoading(msg.phase, msg.count);
            break;

        case "recommend_result":
            renderRecommendResults(msg.items, msg.mode);
            break;
        case "follow_progress":
            setFollowLoading(msg.count);
            break;
        case "follow_new_result":
            renderFollowResults(
                msg.items,
                msg.offset,
                msg.has_more,
                msg.batch_size,
            );
            break;

        case "bookmark_parsed":
            renderBookmarkPreview(msg.urls);
            break;

        case "config":
            if (msg.cpu_count) logicalCpuCount = msg.cpu_count;
            fillConfig(msg.data);
            break;
        case "success":
            toast(msg.msg, "success");
            break;
        case "error":
            toast(msg.msg, "error");
            break;
        case "login_result":
            toast(
                msg.success ? t("toast_login_ok") : t("toast_login_fail"),
                msg.success ? "success" : "error",
            );
            break;
        case "language_set":
            break;
        case "theme_set":
            applyTheme(msg.theme);
            break;
        case "ui_state_saved":
            break;
        case "items_added":
            break;

        case "user_search_result":
            renderUserSearchResults(msg.items);
            break;
        case "user_detail_phase":
            handleUserDetailPhase(msg);
            break;
        case "user_detail_result":
            renderUserDetail(msg.user, msg.items, msg.novel_items);
            break;

        case "follow_user_result":
            if (
                msg.success &&
                currentUserDetail &&
                currentUserDetail.id === msg.uid
            ) {
                currentUserDetail.is_followed = msg.action === "follow";
                renderUserHeaderOnly(currentUserDetail);
                toast(
                    msg.action === "follow"
                        ? t("toast_followed")
                        : t("toast_unfollowed"),
                    "success",
                );
            }
            break;

        case "bookmark_result":
            handleBookmarkResult(msg);
            break;

        case "rate_limited":
            showRateLimitToast(msg.delay);
            break;
        case "latency_result":
            if (msg.success) {
                const slow = msg.latency > 300;
                toast(
                    slow
                        ? t("toast_latency_slow", msg.latency)
                        : t("toast_latency_ok", msg.latency),
                    slow ? "warn" : "success",
                );
            } else {
                toast(t("toast_latency_fail", msg.error), "error");
            }
            break;
        case "startup_latency":
            if (msg.latency > 300) toast(t("toast_network_bad"), "warn");
            break;

        // Account
        case "account_result": {
            currentAccountProfile = msg.profile || {};
            if (Array.isArray(msg.bookmarks)) {
                currentAccountProfile.bookmarks = msg.bookmarks;
                if (msg.bookmarks.length) {
                    renderBookmarksList(msg.bookmarks);
                }
            }
            renderAccount(currentAccountProfile);
            break;
        }
        case "account_list":
            currentAccounts = msg.accounts || [];
            renderAccountList(msg.accounts, msg.current_index);
            if (currentAccountProfile) renderAccount(currentAccountProfile);
            break;
        case "account_added":
            closeAddAccountModal();
            toast(t("account_added"), "success");
            loadAccount(true);
            break;
        case "account_switched":
            toast(t("account_switched"), "success");
            loadAccount(true);
            break;
        case "account_removed":
            toast(t("account_removed"), "success");
            loadAccount(true);
            break;
        case "phpsessid_updated":
            toast(t("toast_phpsessid_saved"), "success");
            send({ cmd: "list_accounts" });
            break;
        case "following_list":
            renderFollowingList(msg.items);
            break;
        case "bookmarks_list":
            renderBookmarksList(msg.items);
            break;
        case "novel_detail_result":
            renderNovelDetail(msg.novel);
            break;
        case "novel_series_result":
            renderNovelSeries(msg.items);
            break;
        case "ui_state":
            if (msg.state) restoreUiState(msg.state);
            break;
    }
}

// ============ Toast ============
let toastTimer = null;
let rateLimitTimer = null;

function clearAllToasts() {
    if (toastTimer) {
        clearTimeout(toastTimer);
        toastTimer = null;
    }
    if (rateLimitTimer) {
        clearInterval(rateLimitTimer);
        rateLimitTimer = null;
    }
}

function toast(msg, type = "") {
    clearAllToasts();
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.className = "toast show " + type;
    toastTimer = setTimeout(() => {
        el.className = "toast " + type;
    }, 2500);
}

function showRateLimitToast(delaySeconds) {
    clearAllToasts();
    const endTime = Date.now() + delaySeconds * 1000;
    const el = document.getElementById("toast");
    const tick = () => {
        const rem = Math.max(0, Math.ceil((endTime - Date.now()) / 1000));
        if (rem <= 0) {
            el.className = "toast";
            if (rateLimitTimer) {
                clearInterval(rateLimitTimer);
                rateLimitTimer = null;
            }
            return;
        }
        const prefix =
            currentLang === "zh-CN"
                ? "⚠️ 触发 API 速率限制"
                : "⚠️ Rate limit triggered";
        const suffix =
            currentLang === "zh-CN" ? "秒后自动重试" : "s until retry";
        el.textContent = `${prefix}，${rem} ${suffix}...`;
        el.className = "toast show warn";
    };
    tick();
    rateLimitTimer = setInterval(tick, 500);
}

// ============ i18n / theme ============
function applyI18n() {
    document.querySelectorAll("[data-i18n]").forEach((el) => {
        el.textContent = t(el.dataset.i18n);
    });
    document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
        el.placeholder = t(el.dataset.i18nPlaceholder);
    });
    document.querySelectorAll("[data-i18n-title]").forEach((el) => {
        el.title = t(el.dataset.i18nTitle);
    });
    updateSelectionCount();
    document.getElementById("conn-text").textContent = isConnected
        ? t("connected")
        : t("connecting");
    const sw = document.getElementById("lang-switcher");
    if (sw) sw.value = currentLang;
    updateDownloadStatusText();
}

function switchLanguage(lang) {
    if (lang !== "zh-CN" && lang !== "en") return;
    currentLang = lang;
    localStorage.setItem("nagato_lang", lang);
    applyI18n();
    send({ cmd: "set_language", lang });
    renderTokenHelp();
    renderSearchExtMenu();
}

function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    document.getElementById("theme-icon").textContent =
        theme === "dark" ? "🌙" : "☀️";
    localStorage.setItem("nagato_theme", theme);
}

function toggleTheme() {
    const cur = document.documentElement.getAttribute("data-theme") || "dark";
    const next = cur === "dark" ? "light" : "dark";
    applyTheme(next);
    send({ cmd: "set_theme", theme: next });
}

const EXT_SEARCH_ENGINES = [
    {
        key: "moewiki",
        icon: "/ext_search_icons/moewiki.png",
        labelKey: "ext_search_moewiki",
        url: "https://zh.moegirl.org.cn/index.php?fulltext=1&search={keyword}",
    },
    {
        key: "wikipedia_zh",
        icon: "/ext_search_icons/wikipedia.png",
        labelKey: "ext_search_wikipedia_zh",
        url: "https://zh.wikipedia.org/w/index.php?title=Special:Search&fulltext=1&search={keyword}",
    },
    {
        key: "wikipedia_en",
        icon: "/ext_search_icons/wikipedia.png",
        labelKey: "ext_search_wikipedia_en",
        url: "https://en.wikipedia.org/w/index.php?title=Special:Search&fulltext=1&search={keyword}",
    },
    {
        key: "baidu",
        icon: "/ext_search_icons/baidu.png",
        labelKey: "ext_search_baidu",
        url: "https://baike.baidu.com/search?enc=utf8&word={keyword}",
    },
    {
        key: "bing",
        icon: "/ext_search_icons/Bing.png",
        labelKey: "ext_search_bing",
        url: "https://www.bing.com/search?q={keyword}",
    },
    {
        key: "google",
        icon: "/ext_search_icons/Google.png",
        labelKey: "ext_search_google",
        url: "https://www.google.com/search?q={keyword}",
    },
];

function renderSearchExtMenu() {
    const menu = document.getElementById("ext-search-menu");
    if (!menu) return;
    menu.innerHTML = EXT_SEARCH_ENGINES.map(
        (e) => `<button type="button" onclick="searchExternal('${e.key}')">
            <img src="${e.icon}" alt="">
            <span data-i18n="${e.labelKey}">${t(e.labelKey)}</span>
        </button>`,
    ).join("");
}

function toggleSearchExtMenu(ev) {
    if (ev) ev.stopPropagation();
    const menu = document.getElementById("ext-search-menu");
    if (!menu) return;
    const isOpen = menu.style.display !== "none" && menu.style.display !== "";
    menu.style.display = isOpen ? "none" : "";
}

function closeSearchExtMenu() {
    const menu = document.getElementById("ext-search-menu");
    if (menu) menu.style.display = "none";
}

function searchExternal(engineKey) {
    const engine = EXT_SEARCH_ENGINES.find((e) => e.key === engineKey);
    if (!engine) return;
    const tag = (document.getElementById("search-tag")?.value || "").trim();
    if (!tag) {
        closeSearchExtMenu();
        return toast(t("toast_need_tag_for_encyclopedia"), "error");
    }
    const url = engine.url.replace("{keyword}", encodeURIComponent(tag));
    window.open(url, "_blank", "noopener");
    closeSearchExtMenu();
}

function renderTokenHelp() {
    const el = document.getElementById("token-help-body");
    if (!el) return;
    if (currentLang === "zh-CN") {
        el.innerHTML = `
            <p>由于 Pixiv 已不再支持用户名密码登录，您需要先获取一个 RefreshToken。以下方式任选其一：</p>
            <div class="help-block">
                <div class="help-block-title">方式一：Pixiv-Viewer 网页端（推荐）</div>
                <ol>
                    <li>安装 <a href="https://einaregilsson.com/redirector/" target="_blank">Redirector</a> 和 <a href="https://www.tampermonkey.net/index.php" target="_blank">Tampermonkey</a> 扩展</li>
                    <li>导入 Redirector 规则：<code>https://pixiv.pictures/helper/Redirector.json</code></li>
                    <li>安装 <a href="https://fastly.jsdelivr.net/gh/asadahimeka/pixiv-viewer@master/public/helper/helper.user.js" target="_blank">登录工具用户脚本</a></li>
                    <li>访问 <a href="https://pixiv.pictures/account/login" target="_blank">pixiv.pictures/account/login</a>，选择 <b>App API (OAuth)</b> 登录</li>
                    <li>登录成功后，在 <a href="https://pixiv.pictures/setting/others" target="_blank">设置页面</a> 导出 RefreshToken</li>
                </ol>
            </div>
            <div class="help-block">
                <div class="help-block-title">方式二：pxder（Node.js）</div>
                <ol>
                    <li>安装 Node.js 16+，执行 <code>npm i -g pxder</code></li>
                    <li>如需代理：<code>pxder --setting</code> → 选择 5 设置代理</li>
                    <li>执行 <code>pxder --login</code> 完成登录</li>
                    <li>执行 <code>pxder --export-token</code> 导出 Token</li>
                </ol>
            </div>
            <div class="help-block">
                <div class="help-block-title">方式三：PixEz（Android/iOS）</div>
                <ol>
                    <li>从 <a href="https://github.com/Notsfsssf/pixez-flutter" target="_blank">GitHub</a> 下载安装</li>
                    <li>登录后进入 <b>更多 → 账户信息 → Token export</b> 导出</li>
                </ol>
            </div>
            <p class="help-warn">⚠️ RefreshToken 时效较长，登录一次保存好即可长期使用。如果无法直连 Pixiv，请先在设置中配置代理。</p>
            <p class="help-note">原始教程：<a href="https://www.nanoka.top/posts/e78ef86/" target="_blank">https://www.nanoka.top/posts/e78ef86/</a></p>
        `;
    } else {
        el.innerHTML = `
            <p>Pixiv no longer supports username/password login. You need a RefreshToken. Choose one:</p>
            <div class="help-block">
                <div class="help-block-title">Method 1: Pixiv-Viewer (recommended)</div>
                <ol>
                    <li>Install <a href="https://einaregilsson.com/redirector/" target="_blank">Redirector</a> and <a href="https://www.tampermonkey.net/index.php" target="_blank">Tampermonkey</a></li>
                    <li>Import redirect rule: <code>https://pixiv.pictures/helper/Redirector.json</code></li>
                    <li>Install the <a href="https://fastly.jsdelivr.net/gh/asadahimeka/pixiv-viewer@master/public/helper/helper.user.js" target="_blank">login helper userscript</a></li>
                    <li>Visit <a href="https://pixiv.pictures/account/login" target="_blank">pixiv.pictures/account/login</a>, choose App API (OAuth)</li>
                    <li>Export the token from <a href="https://pixiv.pictures/setting/others" target="_blank">Settings</a></li>
                </ol>
            </div>
            <div class="help-block">
                <div class="help-block-title">Method 2: pxder (Node.js)</div>
                <ol>
                    <li>Install Node.js 16+, run <code>npm i -g pxder</code></li>
                    <li>Proxy (if needed): <code>pxder --setting</code> → option 5</li>
                    <li>Run <code>pxder --login</code></li>
                    <li>Run <code>pxder --export-token</code></li>
                </ol>
            </div>
            <div class="help-block">
                <div class="help-block-title">Method 3: PixEz (mobile)</div>
                <ol>
                    <li>Download from <a href="https://github.com/Notsfsssf/pixez-flutter" target="_blank">GitHub</a></li>
                    <li>More → Account → Token export</li>
                </ol>
            </div>
            <p class="help-warn">⚠️ RefreshToken is long-lived. Configure a proxy first if you cannot reach Pixiv directly.</p>
            <p class="help-note">Original guide: <a href="https://www.nanoka.top/posts/e78ef86/" target="_blank">https://www.nanoka.top/posts/e78ef86/</a></p>
        `;
    }
}

// ============ Queue status / 队列状态 ============
// Summary progress = finished items + the overall task share of running
// items (task_progress), so the top bar stays monotonic while each item's
// own bar restarts per file and tracks transferred bytes of that file.
// 摘要进度 = 已完成项 + 下载中项的整体任务进度（task_progress）；单项进度条
// 则按当前文件已下载字节显示，切换文件时从 0 重新开始。
function computeActiveFromItems() {
    let count = 0;
    let sum = 0;
    for (const it of queueItems || []) {
        if (it && it.status === "processing") {
            count += 1;
            const live = it.task_progress != null ? it.task_progress : it.progress;
            sum += Number(live) || 0;
        }
    }
    return { count, sum };
}

function refreshQueueSummary() {
    const { count, sum } = computeActiveFromItems();
    const q = lastQueueState.queue || 0;
    const p = lastQueueState.processed || 0;
    const total = q + p + count;
    const done = p + sum / 100;
    const pct = total > 0 ? (done / total) * 100 : 0;
    setEl("progress-fill", (el) => (el.style.width = pct.toFixed(1) + "%"));
    setEl("dl-pct", (el) => (el.textContent = pct.toFixed(1) + "%"));
}

function updateQueueStatus(payload) {
    const q = payload.queue || 0;
    const f = payload.failed || 0;
    const p = payload.processed || 0;
    const running = payload.running || false;
    const stopping = payload.stopping || false;
    const workers = payload.workers || 1;
    if (payload.cpu_count) logicalCpuCount = payload.cpu_count;
    const retryPass = payload.retry_pass || 0;
    const maxRetry = payload.max_retry || 3;

    lastQueueState = {
        queue: q,
        failed: f,
        processed: p,
        running,
        stopping,
        retryPass,
        maxRetry,
    };

    updateSelectionCount();
    refreshQueueSummary();
    setEl("dl-remaining", (el) => (el.textContent = t("dl_remaining_fmt", q)));

    setEl("dl-failed-line", (el) => {
        el.textContent = t("dl_failed_fmt", f);
        el.style.color = f > 0 ? "var(--error)" : "";
    });

    updateDownloadStatusText();

    setEl("dl-threads", (el) => {
        el.value = workers;
        el.max = String(Math.max(1, logicalCpuCount));
    });

    const stopBtn = document.getElementById("btn-stop");
    if (stopBtn) {
        stopBtn.disabled = !running;
        stopBtn.textContent = stopping ? t("btn_stopping") : t("btn_stop");
    }
}

function updateDownloadStatusText() {
    const el = document.getElementById("dl-status");
    if (!el) return;
    if (lastQueueState.stopping) el.textContent = t("dl_status_stopping");
    else if (lastQueueState.running) {
        el.textContent =
            lastQueueState.retryPass > 0
                ? t(
                      "dl_status_retry",
                      lastQueueState.retryPass,
                      lastQueueState.maxRetry,
                  )
                : t("dl_status_running");
    } else el.textContent = t("dl_status_idle");
}

function setEl(id, fn) {
    const el = document.getElementById(id);
    if (el) fn(el);
}

// ============ Selection / 选择 ============
function getActiveTab() {
    const activeTabEl = document.querySelector(".tab.active");
    if (activeTabEl) return activeTabEl.id.replace(/^tab-/, "");
    return null;
}

function getSelectionInfo() {
    const tab = getActiveTab();
    if (tab === "ranking")
        return { containerId: "ranking-list", items: rankingItems };
    if (tab === "search") {
        if (searchActivePane === "novel")
            return {
                containerId: "search-list-novel",
                items: searchNovelItems,
            };
        return { containerId: "search-list-illust", items: searchIllustItems };
    }
    if (tab === "recommend")
        return { containerId: "recommend-list", items: recommendItems };
    if (tab === "follow")
        return { containerId: "follow-list", items: followItems };
    if (tab === "user-detail")
        return { containerId: "user-detail-list", items: userDetailItems };
    return null;
}

function getSelectedRows(containerId) {
    const container = document.getElementById(containerId);
    if (!container) return [];
    return container.querySelectorAll(".work-card.selected, tr.selected");
}

function getSelectionCount() {
    const info = getSelectionInfo();
    if (!info) return 0;
    return getSelectedRows(info.containerId).length;
}

function updateSelectionCount() {
    const count = getSelectionCount();
    const ball = document.getElementById("float-ball");
    const ballCount = document.getElementById("ball-count");
    if (ball) {
        if (count > 0) {
            ball.classList.add("show");
            if (ballCount) ballCount.textContent = count;
        } else {
            ball.classList.remove("show");
        }
    }
}

function onFloatBallClick() {
    const info = getSelectionInfo();
    if (!info) return;
    enqueueSelected(info.containerId, info.items);
}

function enqueueSelected(containerId, items) {
    const selected = [];
    getSelectedRows(containerId).forEach((row) => {
        const it = items[parseInt(row.dataset.idx)];
        if (it) selected.push(it);
    });
    if (!selected.length) return toast(t("toast_no_select"), "error");

    const payload = selected.map((it) => {
        const url =
            it.type === "novel"
                ? `https://www.pixiv.net/novel/show.php?id=${it.id}`
                : `https://www.pixiv.net/artworks/${it.id}`;
        const entry = { url };
        if (it._slim_illust) entry.metadata = { illust: it._slim_illust };
        return entry;
    });
    send({ cmd: "add_items", items: payload });

    getSelectedRows(containerId).forEach((row) => {
        row.classList.remove("selected");
        updateCheckboxIcon(row);
    });
    lastCheckedIdx[containerId] = null;
    updateSelectionCount();
    toast(t("toast_selected_queued", selected.length), "success");
}

// ============ Table sorting / 表格排序 ============
const WORK_COLUMNS = [
    { key: "id", get: "th_pid", numeric: true },
    { key: "title", get: "th_title", numeric: false },
    { key: "page_count", get: "th_pages", numeric: true },
    { key: "author", get: "th_author", numeric: false },
    { key: "views", get: "th_views", numeric: true },
    { key: "bookmarks", get: "th_bookmarks", numeric: true },
    { key: "tags", get: "th_tags", numeric: false },
    { key: "date", get: "th_date", numeric: false },
];

const USER_COLUMNS = [
    { key: "id", get: "th_uid", numeric: true },
    { key: "name", get: "th_name", numeric: false },
    { key: "account", get: "th_account", numeric: false },
    { key: "is_followed", get: "th_followed", numeric: false },
];

const NOVEL_COLUMNS = [
    { key: "id", get: "th_pid", numeric: true },
    { key: "title", get: "th_title", numeric: false },
    { key: "text_length", get: "th_words", numeric: true },
    { key: "author", get: "th_author", numeric: false },
    { key: "bookmarks", get: "th_bookmarks", numeric: true },
    { key: "tags", get: "th_tags", numeric: false },
    { key: "date", get: "th_date", numeric: false },
];

const TABLE_COLUMNS = {
    "ranking-list": WORK_COLUMNS,
    "search-list-illust": WORK_COLUMNS,
    "search-list-novel": NOVEL_COLUMNS,
    "recommend-list": WORK_COLUMNS,
    "follow-list": WORK_COLUMNS,
    "user-detail-list": [
        { key: "id", get: "th_pid", numeric: true },
        { key: "title", get: "th_title", numeric: false },
        { key: "page_count", get: "th_pages", numeric: true },
        { key: "views", get: "th_views", numeric: true },
        { key: "bookmarks", get: "th_bookmarks", numeric: true },
        { key: "tags", get: "th_tags", numeric: false },
        { key: "date", get: "th_date", numeric: false },
    ],
    "user-detail-novel-list": NOVEL_COLUMNS,
    "following-list": [
        { key: "id", get: "th_uid", numeric: true },
        { key: "name", get: "th_name", numeric: false },
        { key: "account", get: "th_account", numeric: false },
        { key: "is_followed", get: "th_followed", numeric: false },
    ],
    "account-bookmarks": WORK_COLUMNS,
};

const sortState = {
    "ranking-list": { col: null, asc: true },
    "search-list-illust": { col: null, asc: true },
    "search-list-novel": { col: null, asc: true },
    "recommend-list": { col: null, asc: true },
    "follow-list": { col: null, asc: true },
    "user-detail-list": { col: null, asc: true },
    "user-detail-novel-list": { col: null, asc: true },
    "following-list": { col: null, asc: true },
    "account-bookmarks": { col: null, asc: true },
};

function getSortValue(item, key) {
    switch (key) {
        case "id":
            return item.id || 0;
        case "title":
            return (item.title || "").toLowerCase();
        case "page_count":
            return item.page_count || 1;
        case "text_length":
            return item.text_length || 0;
        case "author":
            return (item.author || "").toLowerCase();
        case "views":
            return item.views || 0;
        case "bookmarks":
            return item.bookmarks || 0;
        case "likes":
            return item.likes || 0;
        case "tags":
            return (item.tags || []).join(",").toLowerCase();
        case "date":
            return item.date || "";
        case "name":
            return (item.name || "").toLowerCase();
        case "account":
            return (item.account || "").toLowerCase();
        case "is_followed":
            return item.is_followed ? 1 : 0;
        default:
            return "";
    }
}

function sortTable(containerId, colKey) {
    const state = sortState[containerId];
    if (state.col === colKey) state.asc = !state.asc;
    else {
        state.col = colKey;
        state.asc = true;
    }
    applySort(containerId);
}

function applySort(containerId) {
    const state = sortState[containerId];
    const items = tableItemGetters[containerId]
        ? tableItemGetters[containerId]()
        : null;
    if (!items || !items.length) return;

    if (state.col) {
        const colDef = TABLE_COLUMNS[containerId].find(
            (c) => c.key === state.col,
        );
        const numeric = colDef ? colDef.numeric : false;
        items.sort((a, b) => {
            let va = getSortValue(a, state.col);
            let vb = getSortValue(b, state.col);
            if (numeric) {
                const diff = (va || 0) - (vb || 0);
                return state.asc ? diff : -diff;
            }
            va = String(va);
            vb = String(vb);
            if (va < vb) return state.asc ? -1 : 1;
            if (va > vb) return state.asc ? 1 : -1;
            return 0;
        });
    }
    renderTable(containerId, items);
}

// ============ Work card list ============
const CARD_SORT_KEYS = [
    { key: "id", get: "th_pid", defaultDesc: true },
    { key: "date", get: "th_date", defaultDesc: true },
    { key: "author", get: "th_author", defaultDesc: false },
    { key: "bookmarks", get: "th_bookmarks", defaultDesc: true },
    { key: "views", get: "th_views", defaultDesc: true },
];

// 作品列表视图模式：card（卡片）/ list（表格），每个容器独立
const viewModes = {};

function getViewMode(containerId) {
    return viewModes[containerId] || "card";
}

function toggleViewMode(containerId) {
    viewModes[containerId] =
        getViewMode(containerId) === "card" ? "list" : "card";
    renderTable(containerId, tableItemGetters[containerId]());
}

// 排序栏：卡片/列表模式共用，包含视图切换按钮
function buildSortBar(containerId) {
    const state = sortState[containerId] || { col: null, asc: true };
    const cols = TABLE_COLUMNS[containerId] || [];
    const sortKeys = CARD_SORT_KEYS.filter((k) =>
        cols.some((c) => c.key === k.key),
    );
    const mode = getViewMode(containerId);
    const dirLabel = state.col
        ? state.asc
            ? `↑ ${t("sort_asc")}`
            : `↓ ${t("sort_desc")}`
        : `↕ ${t("sort_default")}`;
    return `
        <div class="card-sort-bar">
            <div class="card-sort-dir">
                <button class="card-sort-btn${state.col ? " active" : ""}" type="button"
                    onclick="toggleSortDir('${containerId}')">${dirLabel}</button>
            </div>
            <div class="card-sort-items">
                ${sortKeys
                    .map(
                        (k) =>
                            `<button class="card-sort-btn${state.col === k.key ? " active" : ""}" type="button"
                    onclick="setCardSort('${containerId}', '${k.key}')">${t(k.get)}</button>`,
                    )
                    .join("")}
            </div>
            <button class="card-sort-btn card-sort-mode${mode === "list" ? " active" : ""}"
                type="button" onclick="toggleViewMode('${containerId}')">
                ${mode === "card" ? t("view_mode_list") : t("view_mode_card")}
            </button>
        </div>`;
}

function getThumbUrl(it) {
    const slim = it._slim_illust || {};
    const sp = slim.meta_single_page || {};
    if (sp.original_image_url) return sp.original_image_url;
    if (Array.isArray(slim.meta_pages) && slim.meta_pages.length) {
        const u = slim.meta_pages[0].image_urls || {};
        return u.original || u.large || u.medium || "";
    }
    const u = slim.image_urls || {};
    return u.medium || u.square_medium || u.large || it.thumbnail || "";
}

function setCardSort(containerId, key) {
    const state = sortState[containerId];
    if (!state) return;
    const def = CARD_SORT_KEYS.find((k) => k.key === key);
    if (state.col === key) {
        state.asc = !state.asc;
    } else {
        state.col = key;
        state.asc = def ? !def.defaultDesc : true;
    }
    applySort(containerId);
}

function toggleSortDir(containerId) {
    const state = sortState[containerId];
    if (!state) return;
    state.asc = !state.asc;
    if (state.col) applySort(containerId);
    else renderTable(containerId, tableItemGetters[containerId]());
}

function renderWorkCards(containerId, items, opts) {
    const selectable = opts ? opts.selectable !== false : true;
    const container = document.getElementById(containerId);
    if (!container) return;
    if (!sortState[containerId]) {
        sortState[containerId] = { col: null, asc: true };
    }
    if (!items.length) {
        container.innerHTML = `<div class="empty-msg">${t("no_result")}</div>`;
        updateSelectionCount();
        return;
    }

    const selectedIds = new Set();
    if (selectable) {
        container.querySelectorAll(".work-card.selected").forEach((el) => {
            selectedIds.add(String(el.dataset.id));
        });
    }

    const sortBar = buildSortBar(containerId);

    const cards = items
        .map((it, idx) => {
            const isNovel = it.type === "novel";
            const checked = selectedIds.has(String(it.id));
            const thumb = getThumbUrl(it);
            const thumbHtml = thumb
                ? `<img src="/proxy_image?url=${encodeURIComponent(thumb)}" alt=""
                     loading="lazy" onerror="this.onerror=null;this.remove();">`
                : `<div class="thumb-empty">${t("iv_no_preview")}</div>`;

            let badges = "";
            if (it.is_new) badges += '<span class="badge new">NEW</span>';
            if (it.ai_generated) badges += '<span class="badge ai">AI</span>';
            if (it.restriction) {
                const cls = it.restriction.toLowerCase().replace("-", "");
                badges += `<span class="badge ${cls}">${it.restriction}</span>`;
            }

            const titleLink = isNovel
                ? `<a href="#" data-action="open-novel" data-container="${containerId}"
                     data-idx="${idx}" title="${t("iv_open_pixiv")}">${escapeHtml(truncate(it.title || "", 80))}</a>`
                : `<a href="#" data-action="open-illust" data-container="${containerId}"
                     data-idx="${idx}" title="${t("iv_open_pixiv")}">${escapeHtml(truncate(it.title || "", 80))}</a>`;

            const meta = [`<span class="meta-pid">#${it.id}</span>`];
            if (it.author) {
                meta.push(
                    it.author_id
                        ? `<a class="user-link meta-author" href="#" data-action="open-user"
                             data-uid="${it.author_id}">${escapeHtml(it.author)}</a>`
                        : `<span class="meta-author">${escapeHtml(it.author)}</span>`,
                );
            }
            if (isNovel) {
                meta.push(
                    `<span>${t("th_words")} ${formatNum(it.text_length || 0)}</span>`,
                );
            } else {
                meta.push(`<span>${t("th_pages")} ${it.page_count || 1}</span>`);
            }
            meta.push(
                `<span>${t("th_bookmarks")} ${formatNum(it.bookmarks || 0)}</span>`,
            );
            if (it.views !== undefined && it.views !== null) {
                meta.push(`<span>${t("th_views")} ${formatNum(it.views || 0)}</span>`);
            }
            if (it.date) meta.push(`<span>${escapeHtml(it.date)}</span>`);

            // 作品标签（最多 6 个，超出显示 +N）
            const tagList = (Array.isArray(it.tags) ? it.tags : [])
                .map((x) => (typeof x === "string" ? x : (x && x.name) || ""))
                .filter(Boolean);
            const tagHtml = tagList.length
                ? `<div class="work-card-tags">${tagList
                      .slice(0, 6)
                      .map(
                          (tg) =>
                              `<span class="tag tag-clickable" data-action="tag-search" data-tag="${escapeHtml(tg)}">${escapeHtml(truncate(tg, 14))}</span>`,
                      )
                      .join("")}${
                      tagList.length > 6
                          ? `<span class="tag work-card-tag-more">+${tagList.length - 6}</span>`
                          : ""
                  }</div>`
                : "";

            const openCall = isNovel
                ? `openNovelViewer(${it.id})`
                : `openIllustViewer('${containerId}', ${idx})`;

            return `<div class="work-card${checked ? " selected" : ""}" data-idx="${idx}"
                data-id="${it.id}" onclick="${openCall}">
                <div class="work-card-thumb">${thumbHtml}</div>
                <div class="work-card-info">
                    <div class="work-card-title">${titleLink}${badges}</div>
                    <div class="work-card-meta">${meta.join("")}</div>
                    ${tagHtml}
                </div>
                ${
                    selectable
                        ? `<div class="work-card-check"><img class="row-checkbox"
                    src="/ui_icons/${checked ? "selected" : "unselected"}.svg" alt=""
                    data-action="toggle-checkbox" data-container="${containerId}"
                    data-idx="${idx}"></div>`
                        : ""
                }
            </div>`;
        })
        .join("");

    container.innerHTML = `${sortBar}<div class="card-list">${cards}</div>`;
    updateSelectionCount();
}

// ============ Table render ============
function renderTable(containerId, items, opts) {
    const selectable = opts ? opts.selectable !== false : true;
    const avatarField = opts ? opts.avatarField || null : null;

    const container = document.getElementById(containerId);
    if (!container) {
        console.warn("renderTable: container not found:", containerId);
        return;
    }
    if (!TABLE_COLUMNS[containerId]) {
        console.error("renderTable: missing TABLE_COLUMNS entry:", containerId);
        return;
    }
    // 作品列表：卡片视图走 renderWorkCards，列表视图走表格 + 排序栏
    const isWorkList = TABLE_COLUMNS[containerId].some(
        (c) => c.key === "title",
    );
    if (isWorkList && getViewMode(containerId) === "card") {
        renderWorkCards(containerId, items, opts);
        return;
    }
    const workSortBar = isWorkList ? buildSortBar(containerId) : "";
    if (!sortState[containerId]) {
        sortState[containerId] = { col: null, asc: true };
    }

    if (!items.length) {
        container.innerHTML = `<div class="empty-msg">${t("no_result")}</div>`;
        updateSelectionCount();
        return;
    }

    const selectedPids = new Set();
    if (selectable) {
        container.querySelectorAll("tr.selected").forEach((tr) => {
            const idTd = tr.querySelector('td[data-col="id"]');
            if (idTd) selectedPids.add(idTd.textContent.trim());
        });
    }

    const state = sortState[containerId];
    const cols = TABLE_COLUMNS[containerId];

    let thead = "";
    if (selectable) thead += '<th class="col-checkbox"></th>';
    if (avatarField) thead += '<th class="col-avatar"></th>';
    thead += cols
        .map((c) => {
            const sortable = c.sortable !== false;
            const indicator =
                state.col === c.key ? (state.asc ? " ▲" : " ▼") : "";
            const cls = sortable ? "sortable-th" : "";
            const align = c.numeric ? ' style="text-align:right"' : "";
            const onclick = sortable
                ? ` onclick="sortTable('${containerId}', '${c.key}')"`
                : "";
            return `<th${align} class="${cls}"${onclick}>${t(c.get)}${indicator}</th>`;
        })
        .join("");

    const rows = items
        .map((it, idx) => {
            const isSelected = selectedPids.has(String(it.id));

            let badges = "";
            if (it.is_new) badges += '<span class="badge new">NEW</span>';
            if (it.ai_generated) badges += '<span class="badge ai">AI</span>';
            if (it.restriction) {
                const cls = it.restriction.toLowerCase().replace("-", "");
                badges += `<span class="badge ${cls}">${it.restriction}</span>`;
            }

            const tagsHtml = (it.tags || [])
                .slice(0, 6)
                .map(
                    (tag) =>
                        `<span class="tag tag-clickable" data-action="tag-search"
                   data-tag="${escapeHtml(tag)}"
                   title="${t("tag_search_title")}">${escapeHtml(tag)}</span>`,
                )
                .join("");

            const titleHtml =
                it.type === "novel"
                    ? `<a href="#" class="illust-title-link"
                       data-action="open-novel"
                       data-idx="${idx}"
                       title="${t("iv_open_pixiv")}">${escapeHtml(truncate(it.title || "", 40))}</a>${badges}`
                    : `<a href="#" class="illust-title-link"
                       data-action="open-illust"
                       data-container="${containerId}"
                       data-idx="${idx}"
                       title="${t("iv_open_pixiv")}">${escapeHtml(truncate(it.title || "", 40))}</a>${badges}`;

            let tds = "";
            if (selectable) {
                tds += `<td class="col-checkbox">
                    <img class="row-checkbox"
                         src="/ui_icons/${isSelected ? "selected" : "unselected"}.svg"
                         alt=""
                         data-action="toggle-checkbox"
                         data-container="${containerId}"
                         data-idx="${idx}">
                </td>`;
            }
            if (avatarField) {
                const av = it[avatarField];
                if (av) {
                    tds += `<td class="col-avatar">
                        <img class="account-list-avatar"
                             src="/proxy_image?url=${encodeURIComponent(av)}"
                             alt=""
                             onerror="this.onerror=null; this.removeAttribute('src');">
                    </td>`;
                } else {
                    tds += `<td class="col-avatar"><div class="account-list-avatar"></div></td>`;
                }
            }

            for (const c of cols) {
                switch (c.key) {
                    case "id":
                        tds += `<td data-col="id">${it.id}</td>`;
                        break;
                    case "title":
                        tds += `<td data-col="title">${titleHtml}</td>`;
                        break;
                    case "page_count":
                        tds += `<td data-col="page_count" style="text-align:right">${it.page_count || 1}</td>`;
                        break;
                    case "text_length":
                        tds += `<td data-col="text_length" style="text-align:right">${formatNum(it.text_length)}</td>`;
                        break;
                    case "author":
                        if (it.author_id) {
                            tds += `<td data-col="author"><a href="#" class="user-link"
                            data-action="open-user" data-uid="${it.author_id}"
                            title="${t("th_author_link")}">${escapeHtml(it.author || "")}</a></td>`;
                        } else {
                            tds += `<td data-col="author">${escapeHtml(it.author || "")}</td>`;
                        }
                        break;
                    case "views":
                        tds += `<td data-col="views" style="text-align:right">${formatNum(it.views)}</td>`;
                        break;
                    case "bookmarks":
                        tds += `<td data-col="bookmarks" style="text-align:right">${formatNum(it.bookmarks)}</td>`;
                        break;
                    case "likes":
                        tds += `<td data-col="likes" style="text-align:right">${formatNum(it.likes)}</td>`;
                        break;
                    case "tags":
                        tds += `<td data-col="tags">${tagsHtml}</td>`;
                        break;
                    case "date":
                        tds += `<td data-col="date">${it.date || ""}</td>`;
                        break;
                    case "name":
                        if (it.id) {
                            tds += `<td data-col="name"><a href="#" class="user-link"
                                data-action="open-user" data-uid="${it.id}"
                                title="${t("th_user_detail_link")}">${escapeHtml(it.name || "")}</a></td>`;
                        } else {
                            tds += `<td data-col="name">${escapeHtml(it.name || "")}</td>`;
                        }
                        break;
                    case "account":
                        tds += `<td data-col="account" style="color:var(--text-tertiary)">${escapeHtml(it.account || "")}</td>`;
                        break;
                    case "is_followed":
                        tds += `<td data-col="is_followed">${it.is_followed ? `<span style="color:var(--success)">${t("th_followed_yes")}</span>` : ""}</td>`;
                        break;
                }
            }

            return `<tr data-idx="${idx}" class="${isSelected ? "selected" : ""}">${tds}</tr>`;
        })
        .join("");

    container.innerHTML = `${workSortBar}<table><thead><tr>${thead}</tr></thead><tbody>${rows}</tbody></table>`;
    updateSelectionCount();
}

function updateCheckboxIcon(row) {
    const cb = row.querySelector(".row-checkbox");
    if (!cb) return;
    cb.src = row.classList.contains("selected")
        ? "/ui_icons/selected.svg"
        : "/ui_icons/unselected.svg";
}

function onCheckboxClick(evt, containerId, idx) {
    evt.preventDefault();
    evt.stopPropagation();

    const container = document.getElementById(containerId);
    if (!container) return;
    const rows = container.querySelectorAll(
        "tr[data-idx], .work-card[data-idx]",
    );
    if (!rows[idx]) return;

    const lastIdx = lastCheckedIdx[containerId];

    if (evt.shiftKey && lastIdx !== undefined && lastIdx !== null) {
        const start = Math.min(lastIdx, idx);
        const end = Math.max(lastIdx, idx);
        const targetSelected = !rows[idx].classList.contains("selected");
        for (let i = start; i <= end; i++) {
            const row = rows[i];
            if (!row) continue;
            if (targetSelected) row.classList.add("selected");
            else row.classList.remove("selected");
            updateCheckboxIcon(row);
        }
    } else {
        rows[idx].classList.toggle("selected");
        updateCheckboxIcon(rows[idx]);
    }

    lastCheckedIdx[containerId] = idx;
    updateSelectionCount();
    scheduleUiStateSave();
}

// ============ Table event delegation ============
document.addEventListener(
    "click",
    (e) => {
        const target = e.target.closest("[data-action]");
        if (!target) return;
        const action = target.dataset.action;

        if (action === "toggle-checkbox") {
            e.preventDefault();
            e.stopPropagation();
            onCheckboxClick(
                e,
                target.dataset.container,
                parseInt(target.dataset.idx, 10),
            );
            return;
        }
        if (action === "open-illust") {
            e.preventDefault();
            e.stopPropagation();
            openIllustViewer(
                target.dataset.container,
                parseInt(target.dataset.idx, 10),
            );
            return;
        }
        if (action === "open-user") {
            e.preventDefault();
            e.stopPropagation();
            const uid = parseInt(target.dataset.uid, 10);
            if (uid) openUserDetail(uid);
            return;
        }
        if (action === "tag-search") {
            e.preventDefault();
            e.stopPropagation();
            onTagClick(e, target);
            return;
        }
        if (action === "open-novel") {
            e.preventDefault();
            e.stopPropagation();
            const idx = parseInt(target.dataset.idx, 10);
            const containerId = target.dataset.container || "";
            const getter = tableItemGetters[containerId];
            const list = getter ? getter() : searchNovelItems;
            const it = list[idx];
            if (it) openNovelViewer(it.id);
            return;
        }
    },
    true,
);

// ============ Tag click ============
function onTagClick(evt, el) {
    if (evt) evt.stopPropagation();
    let tag = el.dataset.tag || "";
    const m = tag.match(/^([^(]+?)(?:\(.+\))?$/);
    if (m) tag = m[1].trim();
    if (!tag) return;

    const navBtn = document.querySelector('nav button[data-tab="search"]');
    if (navBtn) navBtn.click();

    setEl("search-tag", (el) => (el.value = tag));
    setEl("search-target", (el) => (el.value = "exact_match_for_tags"));

    const modeSel = document.getElementById("search-mode");
    if (modeSel && modeSel.value !== "illust") {
        modeSel.value = "illust";
        onSearchModeChange();
    }

    closeIllustViewer();
    setTimeout(doSearch, 30);
}

// ============ Nav ============
function switchTab(tabName) {
    const route = TAB_TO_ROUTE[tabName] || tabName;
    if (route === "user-detail") return;
    setRoute(route);
}

document.querySelectorAll("nav button").forEach((btn) => {
    btn.onclick = () => switchTab(btn.dataset.tab);
});

// ============ Search ============
function onRouteSearch(params) {
    const tag = params.tag || "";
    if (!tag) return;
    const mode = params.mode || "illust";
    setEl("search-mode", (el) => (el.value = mode));
    onSearchModeChange();
    setEl("search-tag", (el) => (el.value = tag));
    const prefix = mode === "novel" ? "nsearch-" : "search-";
    if (params.target)
        setEl(prefix + "target", (el) => (el.value = params.target));
    if (params.sort) setEl(prefix + "sort", (el) => (el.value = params.sort));
    if (params.page) setEl(prefix + "page", (el) => (el.value = params.page));
    if (params.pages) setEl(prefix + "pages", (el) => (el.value = params.pages));

    const wantKey = computeSearchKey(
        tag,
        params.target,
        params.sort,
        params.page,
        params.pages,
        mode,
    );
    if (searchDataKey === wantKey) {
        renderSearchHeaderCard();
        setEl("search-result-pane-illust", (el) =>
            el.classList.toggle("active", mode !== "novel"),
        );
        setEl("search-result-pane-novel", (el) =>
            el.classList.toggle("active", mode === "novel"),
        );
        return;
    }
    doSearch();
}

function onDurationChange() {
    const v = document.getElementById("search-duration").value;
    setEl(
        "search-custom-dates",
        (el) => (el.style.display = v === "custom" ? "" : "none"),
    );
}

function doSearch() {
    const tagInput = document.getElementById("search-tag");
    const tag = (tagInput?.value || "").trim();
    if (!tag) return toast(t("toast_need_tag"), "error");

    const mode = document.getElementById("search-mode")?.value || "illust";
    const isNovel = mode === "novel";
    const prefix = isNovel ? "nsearch-" : "search-";
    const sort =
        document.getElementById(prefix + "sort")?.value || "date_desc";
    const target =
        document.getElementById(prefix + "target")?.value ||
        "exact_match_for_tags";
    const durationRaw =
        document.getElementById(prefix + "duration")?.value || "";
    const startPage =
        parseInt(document.getElementById(prefix + "page")?.value) || 1;
    const pages =
        parseInt(document.getElementById(prefix + "pages")?.value) || 1;

    // filters by mode
    let filters;
    if (mode === "novel") {
        filters = { illust: false, manga: false, ugoira: false, novel: true };
    } else {
        const fIllust =
            document.getElementById("search-type-illust")?.checked ?? true;
        const fManga =
            document.getElementById("search-type-manga")?.checked ?? true;
        const fUgoira =
            document.getElementById("search-type-ugoira")?.checked ?? false;
        if (!fIllust && !fManga && !fUgoira)
            return toast(t("toast_need_type"), "error");
        filters = {
            illust: fIllust,
            manga: fManga,
            ugoira: fUgoira,
            novel: false,
        };
    }

    let duration, start_date, end_date;
    if (durationRaw === "custom") {
        start_date =
            document.getElementById(prefix + "start-date")?.value || "";
        end_date = document.getElementById(prefix + "end-date")?.value || "";
        if (!start_date || !end_date)
            return toast(t("toast_need_dates"), "error");
        if (start_date > end_date) return toast(t("toast_date_order"), "error");
    } else if (durationRaw) {
        duration = durationRaw;
    }

    searchDataKey = computeSearchKey(tag, target, sort, startPage, pages, mode);

    const activePane = mode === "novel" ? "novel" : "illust";
    setEl("search-result-pane-illust", (el) =>
        el.classList.toggle("active", activePane === "illust"),
    );
    setEl("search-result-pane-novel", (el) =>
        el.classList.toggle("active", activePane === "novel"),
    );

    setEl(
        activePane === "novel" ? "search-list-novel" : "search-list-illust",
        (el) =>
            (el.innerHTML = `<div class="loading"><div class="spinner"></div>${t("loading_search")}</div>`),
    );
    setEl(
        "search-list-" + (activePane === "novel" ? "illust" : "novel"),
        (el) => (el.innerHTML = ""),
    );
    setEl("search-header-card", (el) => (el.style.display = "none"));

    const payload = {
        cmd: "search",
        tag,
        sort,
        target,
        duration: duration || "",
        start_date: start_date || "",
        end_date: end_date || "",
        start_page: startPage,
        pages,
        filters,
    };
    if (isNovel) {
        payload.mode = "novel";
        payload.lang =
            document.getElementById("nsearch-lang")?.value || "all";
        payload.min_chars =
            parseInt(document.getElementById("nsearch-min-chars")?.value) || 0;
        payload.max_chars =
            parseInt(document.getElementById("nsearch-max-chars")?.value) || 0;
    }
    send(payload);

    setRoute("search", {
        tag,
        mode,
        target,
        sort,
        page: startPage,
        pages,
    });
}

function setSearchLoading(text) {
    setEl(
        "search-list-illust",
        (el) =>
            (el.innerHTML = `<div class="loading"><div class="spinner"></div>${t("loading_search")}</div>`),
    );
    setEl("search-list-novel", (el) => (el.innerHTML = ""));
}

function switchSearchPane(pane) {
    if (pane !== "illust" && pane !== "novel") return;
    searchActivePane = pane;

    document
        .querySelectorAll(".search-pane-tab")
        .forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".search-result-pane").forEach((p) => {
        p.classList.remove("active");
        // 清掉可能残留的内联 display，让 .active 类接管显隐
        p.style.display = "";
    });

    const tabBtn = document.getElementById(`search-pane-tab-${pane}`);
    const tabEl = document.getElementById(`search-result-pane-${pane}`);
    if (tabBtn) tabBtn.classList.add("active");
    if (tabEl) {
        tabEl.classList.add("active");
        tabEl.style.display = ""; // 再清一次，避免被别处设置过
    }

    setEl(
        "search-tag-toggle-hot",
        (el) => (el.style.display = pane === "novel" ? "none" : ""),
    );
    // 切到小说且小说无数据 → 给出明确提示
    if (pane === "novel" && searchNovelItemsRaw.length === 0) {
        const container = document.getElementById("search-list-novel");
        if (container) {
            container.innerHTML = `<div class="empty-msg">${t("search_no_novel")}</div>`;
        }
    } else {
        updateSearchHeaderTotal();
    }

    buildTagCloud(
        "search-tag-all-cloud",
        pane === "novel" ? searchNovelItemsRaw : searchIllustItemsRaw,
        "applySearchTagFilter",
    );
    updateSelectionCount();
    scheduleUiStateSave();
}

function renderSearchResults(
    items,
    novelItems,
    startPage,
    pages,
    total,
    relatedTags,
    tag,
    mode,
    novelTotal,
    tagPixpedia,
) {
    searchIllustItemsRaw = items || [];
    searchNovelItemsRaw = novelItems || [];
    searchCurrentTag = tag || "";
    searchTotal = total || 0;
    searchNovelTotal = novelTotal || 0;
    searchTagPixpedia = tagPixpedia || null;
    searchRelatedTags = relatedTags || [];

    if (filterSets["search-tag-all-cloud"]) {
        filterSets["search-tag-all-cloud"].clear();
    }

    if (mode === "novel" && searchNovelItemsRaw.length) {
        searchActivePane = "novel";
    } else if (searchIllustItemsRaw.length) {
        searchActivePane = "illust";
    } else {
        searchActivePane = "novel";
    }

    renderSearchHeaderCard();
    applySearchBookmarkFilter(startPage, pages);
    switchSearchPane(searchActivePane);

    // 只要有任意一类结果，就显示插画/小说子标签栏
    const hasAny = searchIllustItemsRaw.length + searchNovelItemsRaw.length > 0;
    setEl(
        "search-pane-tabs",
        (el) => (el.style.display = hasAny ? "" : "none"),
    );

    // 无小说结果时，直接把子标签栏隐藏掉只剩插画，减少噪音
    setEl(
        "search-pane-tab-novel",
        (el) => (el.style.display = searchNovelItemsRaw.length ? "" : "none"),
    );
}

function renderSearchHeaderCard() {
    const card = document.getElementById("search-header-card");
    if (!card) return;

    const mode = document.getElementById("search-mode")?.value;
    if (mode === "user" || !searchCurrentTag) {
        card.style.display = "none";
        return;
    }
    card.style.display = "";

    setEl(
        "search-header-title-text",
        (el) => (el.textContent = searchCurrentTag),
    );

    setEl("search-tag-hot-wrap", (el) => (el.style.display = "none"));
    setEl("search-tag-all-wrap", (el) => (el.style.display = "none"));
    document
        .querySelectorAll(".search-tag-toggle")
        .forEach((b) => b.classList.remove("expanded"));

    buildHotTagCloud("search-tag-hot-cloud", searchRelatedTags);
    buildTagCloud(
        "search-tag-all-cloud",
        searchActivePane === "novel"
            ? searchNovelItemsRaw
            : searchIllustItemsRaw,
        "applySearchTagFilter",
    );

    renderSearchPixpedia();
    updateSearchHeaderTotal();
}

function renderSearchPixpedia() {
    const img = document.getElementById("search-header-pixpedia");
    if (!img) return;
    const pp = searchTagPixpedia;
    if (!pp || !pp.image) {
        img.style.display = "none";
        img.removeAttribute("src");
        img.dataset.pixpediaId = "";
        return;
    }
    img.style.display = "";
    img.src = `/proxy_image?url=${encodeURIComponent(pp.image)}`;
    img.dataset.pixpediaId = pp.id || "";
    img.title = t("tag_pixpedia_open");
}

function openSearchTagPixpedia() {
    const img = document.getElementById("search-header-pixpedia");
    const id = img?.dataset.pixpediaId;
    if (!id) return;
    openIllustViewerById(id);
}

// 按作品 ID 打开查看器：先向后端取详情，回包后以「只含该作品」的列表打开
function openIllustViewerById(id) {
    if (!id) return;
    ivPendingIllustId = String(id);
    send({ cmd: "illust_detail", id: ivPendingIllustId });
}

function openIllustViewerItems(items, idx, containerId) {
    const it = items?.[idx];
    if (!it) return;
    ivState.containerId = containerId || ivState.containerId;
    ivState.items = items;
    ivState.idx = idx;

    renderIllustViewer();
    document.getElementById("illust-viewer-modal").classList.add("show");
}

function updateSearchHeaderTotal() {
    setEl("search-header-total", (el) => {
        if (searchActivePane === "novel") {
            const n = searchNovelTotal || searchNovelItemsRaw.length;
            el.textContent = n ? t("search_total_novel", formatNum(n)) : "";
        } else {
            el.textContent = searchTotal
                ? t("search_total", formatNum(searchTotal))
                : "";
        }
    });
}

function buildHotTagCloud(containerId, tags) {
    const container = document.getElementById(containerId);
    if (!container) return;
    if (!tags || !tags.length) {
        container.innerHTML = `<div class="empty-msg" style="padding:8px">${t("no_result")}</div>`;
        return;
    }
    container.innerHTML = tags
        .map(
            (tag) => `<span class="tag-chip" data-tag="${escapeHtml(tag)}"
            onclick="onHotTagClick(event, this)">${escapeHtml(tag)}</span>`,
        )
        .join("");
}

function onHotTagClick(evt, el) {
    if (evt) evt.stopPropagation();
    const tag = el.dataset.tag || "";
    if (!tag) return;
    setEl("search-tag", (input) => (input.value = tag));
    doSearchFromTopbar();
}

function toggleTagCloud(cloudId, btn, siblingCloudId) {
    const wrap = document.getElementById(cloudId + "-wrap");
    if (!wrap) return;
    const isOpen = wrap.style.display !== "none";
    if (isOpen) {
        wrap.style.display = "none";
        if (btn) btn.classList.remove("expanded");
    } else {
        // 同一页多个云互斥：展开一个时收起另一个
        if (siblingCloudId) {
            const sw = document.getElementById(siblingCloudId + "-wrap");
            if (sw) sw.style.display = "none";
            const sb = document.querySelector(
                `[data-cloud="${siblingCloudId}"]`,
            );
            if (sb) sb.classList.remove("expanded");
        }
        wrap.style.display = "";
        if (btn) btn.classList.add("expanded");
    }
}

// 云按钮高亮：有生效的筛选项时，按钮显示 accent 色与数量徽标
function updateCloudButtonState(cloudId) {
    const btn = document.querySelector(`[data-cloud="${cloudId}"]`);
    if (!btn) return;
    const set = filterSets[cloudId];
    const n = set ? set.size : 0;
    btn.classList.toggle("active", n > 0);
    let badge = btn.querySelector(".cloud-filter-badge");
    if (n > 0) {
        if (!badge) {
            badge = document.createElement("span");
            badge.className = "cloud-filter-badge";
            btn.appendChild(badge);
        }
        badge.textContent = String(n);
    } else if (badge) {
        badge.remove();
    }
}

function toggleSearchTagCloud(which, btn) {
    const hotWrap = document.getElementById("search-tag-hot-wrap");
    const allWrap = document.getElementById("search-tag-all-wrap");
    const buttons = document.querySelectorAll(".search-tag-toggle");

    const targetWrap = which === "hot" ? hotWrap : allWrap;
    const otherWrap = which === "hot" ? allWrap : hotWrap;
    if (!targetWrap) return;

    // 只有明确的 "none" 才算收起；其余（"" 或未设值）视作展开
    const isOpen = targetWrap.style.display !== "none";

    if (isOpen) {
        // 点已展开的按钮 → 收起
        targetWrap.style.display = "none";
        buttons.forEach((b) => b.classList.remove("expanded"));
        return;
    }

    // 打开自己，关掉另一个
    if (otherWrap) otherWrap.style.display = "none";
    buttons.forEach((b) => b.classList.remove("expanded"));
    targetWrap.style.display = "";
    if (btn) btn.classList.add("expanded");
}

function applySearchTagFilter() {
    applySearchBookmarkFilter();
}

function applySearchBookmarkFilter(startPage, pages) {
    const bmMinEl = document.getElementById("search-bm-min");
    const bmMaxEl = document.getElementById("search-bm-max");
    const bmMin = bmMinEl ? parseInt(bmMinEl.value) || 0 : 0;
    const bmMax = bmMaxEl ? parseInt(bmMaxEl.value) || 0 : 0;

    const chipTags = [...(filterSets["search-tag-all-cloud"] || [])].map((x) =>
        x.toLowerCase(),
    );

    const runFilter = (raw) => {
        let out = raw || [];
        if (bmMin > 0 || bmMax > 0) {
            out = out.filter((it) => {
                const bm = it.bookmarks || 0;
                if (bmMin > 0 && bm < bmMin) return false;
                if (bmMax > 0 && bm > bmMax) return false;
                return true;
            });
        }
        if (chipTags.length) {
            out = out.filter((it) => {
                const s = (it.tags || []).join(" ").toLowerCase();
                return chipTags.every((k) => s.includes(k));
            });
        }
        return out;
    };

    searchIllustItems = runFilter(searchIllustItemsRaw);
    searchNovelItems = runFilter(searchNovelItemsRaw);

    renderTable("search-list-illust", searchIllustItems);
    renderTable("search-list-novel", searchNovelItems);

    updateSearchHeaderTotal();

    if (startPage !== undefined && pages !== undefined) {
        const totalVisible = searchIllustItems.length + searchNovelItems.length;
        toast(t("toast_search_done", totalVisible), "success");
    }
}

function onSearchBarFocus() {
    const activeTab = getActiveTab();
    if (activeTab === "search") return;
    switchTab("search");
}

function doSearchFromTopbar() {
    closeSearchSettings();
    const mode = document.getElementById("search-mode").value;
    if (mode === "user") doUserSearch();
    else doSearch();
}

function onSearchModeChange() {
    const mode = document.getElementById("search-mode").value;
    const isUser = mode === "user";
    const isNovel = mode === "novel";
    setEl(
        "search-settings-illust",
        (el) => (el.style.display = mode === "illust" ? "" : "none"),
    );
    setEl(
        "search-settings-novel",
        (el) => (el.style.display = isNovel ? "" : "none"),
    );
    setEl(
        "search-settings-user",
        (el) => (el.style.display = isUser ? "" : "none"),
    );
    // 小说模式隐藏插画专属：作品类型/收藏数
    setEl(
        "search-type-row",
        (el) => (el.style.display = isNovel ? "none" : ""),
    );
    setEl(
        "search-bookmark-row",
        (el) => (el.style.display = isNovel ? "none" : ""),
    );
    setEl(
        "search-header-card",
        (el) =>
            (el.style.display =
                mode === "user" || !searchCurrentTag ? "none" : ""),
    );
}

function onNovelDurationChange() {
    const v = document.getElementById("nsearch-duration").value;
    setEl(
        "nsearch-custom-dates",
        (el) => (el.style.display = v === "custom" ? "" : "none"),
    );
}

function openSearchSettings() {
    const mode = document.getElementById("search-mode").value;
    setEl(
        "search-settings-illust",
        (el) => (el.style.display = mode === "illust" ? "" : "none"),
    );
    setEl(
        "search-settings-novel",
        (el) => (el.style.display = mode === "novel" ? "" : "none"),
    );
    setEl(
        "search-settings-user",
        (el) => (el.style.display = mode === "user" ? "" : "none"),
    );
    document.getElementById("search-settings-modal").classList.add("show");
}

function closeSearchSettings() {
    document.getElementById("search-settings-modal").classList.remove("show");
}

function doUserSearch() {
    const word = document.getElementById("search-tag").value.trim();
    if (!word) return toast(t("toast_need_keyword"), "error");
    const page = parseInt(document.getElementById("usearch-page").value) || 1;
    const offset = (page - 1) * 30;

    switchTab("search");

    // 隐藏作品搜索专属组件
    setEl("search-header-card", (el) => (el.style.display = "none"));
    setEl("search-pane-tabs", (el) => (el.style.display = "none"));

    // 强制切到插画面板作为用户结果的载体
    searchActivePane = "illust";
    document
        .querySelectorAll(".search-result-pane")
        .forEach((p) => p.classList.remove("active"));
    setEl("search-result-pane-illust", (el) => el.classList.add("active"));
    setEl("search-result-pane-novel", (el) => el.classList.remove("active"));

    setEl(
        "search-list-illust",
        (el) =>
            (el.innerHTML = `<div class="loading"><div class="spinner"></div>${t("loading_usearch")}</div>`),
    );

    send({ cmd: "search_users", word, offset });
}

function renderUserSearchResults(items) {
    userSearchItems = items;
    const container = document.getElementById("search-list-illust");
    if (!container) return;

    if (!items.length) {
        container.innerHTML = `<div class="empty-msg">${t("no_result")}</div>`;
    } else {
        const rows = items
            .map(
                (u) => `
            <tr>
                <td>${u.id}</td>
                <td><a href="#" class="user-link"
                       data-action="open-user" data-uid="${u.id}"
                       title="${t("th_user_detail_link")}">${escapeHtml(u.name)}</a></td>
                <td style="color:var(--text-tertiary)">${escapeHtml(u.account)}</td>
                <td>${u.is_followed ? `<span style="color:var(--success)">${t("th_followed_yes")}</span>` : ""}</td>
            </tr>`,
            )
            .join("");
        container.innerHTML = `<table>
            <thead><tr>
                <th>${t("th_uid")}</th><th>${t("th_name")}</th>
                <th>${t("th_account")}</th><th>${t("th_followed")}</th>
            </tr></thead>
            <tbody>${rows}</tbody>
        </table>`;
    }

    setEl(
        "usearch-status",
        (el) => (el.textContent = t("status_done", items.length)),
    );
    toast(t("toast_user_search_done", items.length), "success");
}

// ============ Ranking ============
let rankingCurrentMode = "day";
let rankingCurrentDate = "";
let rankingFetchedAt = 0;

function updateRankingTabsUI() {
    document.querySelectorAll(".ranking-type-tab").forEach((b) => {
        b.classList.toggle("active", b.dataset.type === rankingCurrentMode);
    });
    setEl(
        "ranking-date-bar",
        (el) => (el.style.display = rankingCurrentMode === "day" ? "" : "none"),
    );
}

function buildRankingDateOptions() {
    const sel = document.getElementById("ranking-date-select");
    if (!sel) return;
    const opts = [];
    const today = new Date();
    for (let i = 0; i < 7; i++) {
        const d = new Date(today);
        d.setDate(today.getDate() - i);
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, "0");
        const day = String(d.getDate()).padStart(2, "0");
        const v = `${y}-${m}-${day}`;
        opts.push(`<option value="${v}">${v}</option>`);
    }
    sel.innerHTML = opts.join("");
}

function onRankingTypeClick(mode) {
    if (rankingCurrentMode === mode) return;
    rankingCurrentMode = mode;
    updateRankingTabsUI();
    if (mode === "day") {
        rankingCurrentDate =
            document.getElementById("ranking-date-select")?.value || "";
    } else {
        rankingCurrentDate = "";
    }
    setRoute("ranking", { mode: rankingCurrentMode, date: rankingCurrentDate });
}

function onRankingDateChange() {
    rankingCurrentDate =
        document.getElementById("ranking-date-select")?.value || "";
    setRoute("ranking", { mode: rankingCurrentMode, date: rankingCurrentDate });
}

function onRouteRanking(params) {
    const newMode = params.mode || "day";
    const newDate = params.date || "";

    // 先看当前显示的数据是不是这个类型
    const sameAsShown =
        newMode === rankingShownMode && newDate === rankingShownDate;
    const isEmpty = rankingItemsAll.length === 0;
    const isStale = isRankingExpired(rankingFetchedAt);

    // 更新 UI 状态
    rankingCurrentMode = newMode;
    rankingCurrentDate = newDate;
    updateRankingTabsUI();
    if (newMode === "day" && newDate) {
        setEl("ranking-date-select", (el) => (el.value = newDate));
    }

    // 类型不同 / 无数据 / 过期 → 都需拉取
    if (!sameAsShown || isEmpty || isStale) {
        fetchRanking();
    }
}

function fetchRanking() {
    setRankingLoading("loading", "");
    send({
        cmd: "ranking",
        mode: rankingCurrentMode,
        date: rankingCurrentDate,
    });
}

function renderRankingResults(items, stats) {
    rankingItemsAll = items || [];
    rankingItems = rankingItemsAll.slice();
    rankingFetchedAt = Date.now();
    rankingShownMode = rankingCurrentMode;
    rankingShownDate = rankingCurrentDate;

    filterSets["ranking-tag-cloud"].clear();
    buildTagCloud("ranking-tag-cloud", rankingItems, "filterRankingByTags");
    renderTable("ranking-list", rankingItems);
    setEl("ranking-status", (el) => (el.textContent = ""));
    scheduleUiStateSave();
}

function setRankingLoading(phase, count) {
    setEl(
        "ranking-list",
        (el) =>
            (el.innerHTML = `<div class="loading"><div class="spinner"></div>${t("loading_ranking")} (${phase}: ${count})</div>`),
    );
    setEl(
        "ranking-status",
        (el) => (el.textContent = t("status_requesting", `${phase}: ${count}`)),
    );
}

function filterRankingByTags() {
    const chipTags = [...filterSets["ranking-tag-cloud"]].map((x) =>
        x.toLowerCase(),
    );
    if (chipTags.length === 0) rankingItems = rankingItemsAll.slice();
    else {
        rankingItems = rankingItemsAll.filter((it) => {
            const s = (it.tags || []).join(" ").toLowerCase();
            return chipTags.every((k) => s.includes(k));
        });
    }
    renderTable("ranking-list", rankingItems);
}

// ============ Tag cloud ============
function buildTagCloud(containerId, items, callbackName, field = "tags") {
    const container = document.getElementById(containerId);
    if (!container) return;
    const freq = {};
    for (const it of items) {
        if (field === "author") {
            const a = it.author || "";
            if (a) freq[a] = (freq[a] || 0) + 1;
        } else {
            for (const tag of it.tags || []) freq[tag] = (freq[tag] || 0) + 1;
        }
    }
    const sorted = Object.entries(freq)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 50);
    const picked = filterSets[containerId];
    container.innerHTML = sorted
        .map(
            ([tag, count]) =>
                `<span class="tag-chip${picked && picked.has(tag) ? " active" : ""}"
            data-tag="${escapeHtml(tag)}"
            onclick="tagChipClick(this, '${containerId}', '${callbackName}')">
            ${escapeHtml(tag)}<span class="count">${count}</span>
        </span>`,
        )
        .join("");
    updateCloudButtonState(containerId);
}

function tagChipClick(el, cloudId, callbackName) {
    const tag = el.dataset.tag;
    const set = filterSets[cloudId];
    if (!set) return;
    if (set.has(tag)) {
        set.delete(tag);
        el.classList.remove("active");
    } else {
        set.add(tag);
        el.classList.add("active");
    }
    if (callbackName === "filterRankingByTags") filterRankingByTags();
    else if (callbackName === "applyUserDetailFilter") applyUserDetailFilter();
    else if (callbackName === "applyFollowFilter") applyFollowFilter();
    else if (callbackName === "applyRecommendFilter") applyRecommendFilter();
    updateCloudButtonState(cloudId);
}

function toggleCloud(sectionId) {
    const el = document.getElementById(sectionId);
    if (el) el.classList.toggle("collapsed");
}

// ============ Follow filter ============
function applyFollowFilter() {
    const chipTags = [...filterSets["follow-tag-cloud"]].map((x) =>
        x.toLowerCase(),
    );
    const chipAuthors = [...filterSets["follow-author-cloud"]];
    let filtered = followItemsAll.slice();
    if (chipTags.length) {
        filtered = filtered.filter((it) => {
            const s = (it.tags || []).join(" ").toLowerCase();
            return chipTags.every((k) => s.includes(k));
        });
    }
    if (chipAuthors.length) {
        filtered = filtered.filter((it) =>
            chipAuthors.includes(it.author || ""),
        );
    }
    followItems = filtered;
    renderTable("follow-list", followItems);
}

// ============ Follow new ============
let followFetchedAt = 0;

function onRouteFollow(params) {
    const restrict = params.restrict || "all";
    const offset = parseInt(params.offset) || 0;
    setEl("follow-restrict", (el) => (el.value = restrict));
    followCurrentOffset = offset;
    if (followItemsAll.length === 0 || isExpired(followFetchedAt)) {
        loadFollowNew(offset);
    }
}

function renderFollowResults(items, offset, hasMore, batchSize) {
    const btn = document.getElementById("btn-load-follow");
    if (btn) btn.disabled = false;

    followItemsAll = items;
    followCurrentOffset = offset;
    followBatchSize = batchSize || 300;
    followItems = items.slice();
    filterSets["follow-tag-cloud"].clear();
    filterSets["follow-author-cloud"].clear();

    try {
        buildTagCloud("follow-tag-cloud", items, "applyFollowFilter", "tags");
        buildTagCloud(
            "follow-author-cloud",
            items,
            "applyFollowFilter",
            "author",
        );
        renderTable("follow-list", followItems);
    } catch (e) {
        console.error(e);
        return;
    }

    const page = Math.floor(offset / followBatchSize) + 1;
    setEl(
        "follow-status",
        (el) => (el.textContent = t("status_done", items.length)),
    );
    const pageEl = document.getElementById("follow-page-info");
    if (pageEl) pageEl.textContent = t("page_label", page);

    if (!hasMore) {
        toast(t("toast_follow_end"), "warn");
        if (pageEl) pageEl.textContent += " · " + t("toast_follow_end");
    } else {
        toast(t("toast_follow_done", items.length), "success");
    }
    followFetchedAt = Date.now();
    scheduleUiStateSave();
}

function loadFollowNew(offset) {
    const restrict = document.getElementById("follow-restrict").value;
    setFollowLoading(0);
    send({ cmd: "follow_new", offset, restrict });
}

function setFollowLoading(count) {
    setEl(
        "follow-list",
        (el) =>
            (el.innerHTML = `<div class="loading"><div class="spinner"></div>${t("loading_follow")} (${count})</div>`),
    );
}

function followPrevPage() {
    if (followCurrentOffset <= 0) return toast(t("toast_first_page"), "error");
    loadFollowNew(Math.max(0, followCurrentOffset - followBatchSize));
}

function followNextPage() {
    loadFollowNew(followCurrentOffset + followBatchSize);
}

// ============ Recommend ============
function onRouteRecommend(params) {
    const mode = params.mode || "auto";
    const pid = params.pid ? parseInt(params.pid) : null;
    if (mode === "work") {
        if (!pid) return;
        setEl("recommend-pid", (el) => (el.value = pid));
        if (recommendItems.length === 0) doRecommend("work");
        return;
    }
    if (recommendItems.length === 0) doRecommend(mode);
}

function doRecommend(mode) {
    let pid = null;
    if (mode === "work") {
        const v = document.getElementById("recommend-pid").value.trim();
        if (!v) return toast(t("toast_need_pid"), "error");
        pid = parseInt(v);
        if (!pid || pid <= 0) return toast(t("toast_invalid_pid"), "error");
    }
    setEl(
        "recommend-list",
        (el) =>
            (el.innerHTML = `<div class="loading"><div class="spinner"></div>${t("loading_recommend")}</div>`),
    );
    setEl(
        "recommend-status",
        (el) => (el.textContent = t("status_requesting", mode)),
    );
    document.getElementById("btn-rec-auto").disabled = true;

    const cmd = { cmd: "recommend", mode, limit: 120 };
    if (pid) cmd.pid = pid;
    const params = { mode };
    if (mode === "work" && pid) params.pid = pid;
    setRoute("recommended", params);
    send(cmd);
}

function renderRecommendResults(items, mode) {
    recommendItemsAll = items || [];
    recommendItems = recommendItemsAll.slice();
    if (filterSets["recommend-tag-cloud"]) {
        filterSets["recommend-tag-cloud"].clear();
    }
    renderTable("recommend-list", recommendItems);
    buildTagCloud(
        "recommend-tag-cloud",
        recommendItemsAll,
        "applyRecommendFilter",
    );
    document.getElementById("btn-rec-auto").disabled = false;
    setEl(
        "recommend-status",
        (el) =>
            (el.textContent = t("status_done_recommend", items.length, mode)),
    );
    toast(t("toast_recommend_done", items.length), "success");
    scheduleUiStateSave();
}

function applyRecommendFilter() {
    const chipTags = [...(filterSets["recommend-tag-cloud"] || [])].map((x) =>
        x.toLowerCase(),
    );
    if (chipTags.length === 0) {
        recommendItems = recommendItemsAll.slice();
    } else {
        recommendItems = recommendItemsAll.filter((it) => {
            const s = (it.tags || []).join(" ").toLowerCase();
            return chipTags.every((k) => s.includes(k));
        });
    }
    renderTable("recommend-list", recommendItems);
}

function openAdvancedRecommend() {
    document.getElementById("advanced-rec-modal").classList.add("show");
}

function closeAdvancedRecommend() {
    document.getElementById("advanced-rec-modal").classList.remove("show");
}

function submitAdvancedRecommend() {
    const seedsRaw = document.getElementById("adv-seeds").value.trim();
    const viewedRaw = document.getElementById("adv-viewed").value.trim();
    const includeRanking = document.getElementById("adv-ranking").checked;
    const includePrivacy = document.getElementById("adv-privacy").checked;
    const limit = parseInt(document.getElementById("adv-limit").value) || 60;

    const seedList = seedsRaw
        ? seedsRaw
              .split(",")
              .map((s) => s.trim())
              .filter((s) => s)
        : [];
    for (const s of seedList) {
        if (!/^\d+$/.test(s))
            return toast(t("toast_adv_seeds_invalid", s), "error");
    }
    if (seedList.length > 30) return toast(t("toast_adv_seeds_max"), "error");

    const viewedList = viewedRaw
        ? viewedRaw
              .split(",")
              .map((s) => s.trim())
              .filter((s) => s)
        : [];
    for (const v of viewedList) {
        if (!/^\d+$/.test(v))
            return toast(t("toast_adv_viewed_invalid", v), "error");
    }
    if (viewedList.length > 30)
        return toast(t("toast_adv_viewed_max"), "error");
    if (limit < 1 || limit > 120) return toast(t("toast_adv_limit"), "error");

    closeAdvancedRecommend();
    const params = {};
    if (seedList.length) params.bookmark_illust_ids = seedList;
    if (viewedList.length) params.viewed = viewedList;
    if (includeRanking) params.include_ranking_illusts = true;
    if (includePrivacy) params.include_privacy_policy = true;

    setEl(
        "recommend-list",
        (el) =>
            (el.innerHTML = `<div class="loading"><div class="spinner"></div>${t("loading_adv_recommend")}</div>`),
    );
    setEl(
        "recommend-status",
        (el) => (el.textContent = t("status_requesting", "advanced")),
    );
    document.getElementById("btn-rec-auto").disabled = true;
    send({ cmd: "recommend", mode: "advanced", limit, params });
}

// ============ User detail ============
let userDetailNovelRequested = false;
let pendingUserDetailPane = null;

function switchUserDetailPane(pane) {
    if (pane !== "illust" && pane !== "novel") return;
    userDetailActivePane = pane;
    document
        .querySelectorAll("#udetail-pane-tabs .search-pane-tab")
        .forEach((b) => b.classList.remove("active"));
    document
        .getElementById(`udetail-pane-tab-${pane}`)
        ?.classList.add("active");
    document
        .querySelectorAll("#tab-user-detail .search-result-pane")
        .forEach((p) => p.classList.remove("active"));
    document
        .getElementById(`user-detail-pane-${pane}`)
        ?.classList.add("active");
    // 小说作品缺失时按需补拉一次（例如从旧缓存恢复的用户详情）
    if (pane === "novel" && userDetailUid && !userDetailNovelAll.length
        && !userDetailNovelRequested) {
        userDetailNovelRequested = true;
        pendingUserDetailPane = "novel";
        send({ cmd: "user_detail", uid: userDetailUid });
    }
}

function renderUserDetail(user, items, novelItems) {
    if (!user || !user.id) {
        setEl(
            "udetail-header",
            (el) =>
                (el.innerHTML = `<div class="empty-msg">${t("account_load_failed")}</div>`),
        );
        setEl("btn-load-udetail", (el) => (el.disabled = false));
        return;
    }
    userDetailUid = user.id;
    userDetailNovelRequested = true;
    renderUserHeaderOnly(user);
    setEl("udetail-uid", (el) => (el.value = user.id));

    userDetailAllItems = items || [];
    userDetailItems = userDetailAllItems.slice();
    userDetailNovelAll = novelItems || [];
    userDetailNovel = userDetailNovelAll.slice();
    if (filterSets["udetail-tag-cloud"]) {
        filterSets["udetail-tag-cloud"].clear();
    }

    buildTagCloud(
        "udetail-tag-cloud",
        userDetailItems,
        "applyUserDetailFilter",
    );
    renderTable("user-detail-list", userDetailItems);
    renderTable("user-detail-novel-list", userDetailNovel);
    const pane = pendingUserDetailPane || "illust";
    pendingUserDetailPane = null;
    switchUserDetailPane(pane);
    scheduleUiStateSave();
}

function openUserDetail(uid) {
    if (!uid) return;
    setRoute("users", {}, uid);
}

function onRouteUsers(uid) {
    if (!uid) return;
    if (userDetailUid === uid && userDetailAllItems.length) {
        // 已有数据，直接显示
        return;
    }
    // 请求
    setEl(
        "udetail-header",
        (el) =>
            (el.innerHTML = `<div class="loading"><div class="spinner"></div>${t("loading_user")}</div>`),
    );
    setEl("udetail-status", (el) => (el.textContent = `UID: ${uid}`));
    setEl("btn-load-udetail", (el) => (el.disabled = true));
    send({ cmd: "user_detail", uid });
}
function resetUserDetailView() {
    userDetailUid = null;
    userDetailItems = [];
    userDetailAllItems = [];
    currentUserDetail = null;
    document.body.style.removeProperty("--user-bg");
    document.body.classList.remove("has-user-bg");

    setEl("udetail-tag-cloud", (el) => (el.innerHTML = ""));
    filterSets["udetail-tag-cloud"] = new Set();
    setEl("user-detail-list", (el) => (el.innerHTML = ""));
    setEl("udetail-header", (el) => (el.innerHTML = ""));
}

function loadUserDetailFromInput() {
    const v = document.getElementById("udetail-uid").value.trim();
    if (!v) return toast(t("toast_need_uid"), "error");
    const uid = parseInt(v);
    if (!uid) return toast(t("toast_invalid_uid"), "error");
    openUserDetail(uid);
}

function handleUserDetailPhase(msg) {
    if (msg.phase === "detail") {
        renderUserHeaderOnly(msg.user);
    } else if (msg.phase === "illusts") {
        setEl(
            "udetail-status",
            (el) =>
                (el.textContent = t(
                    "status_loading_user_illusts",
                    msg.page,
                    msg.count,
                )),
        );
        setEl(
            "user-detail-list",
            (el) =>
                (el.innerHTML = `<div class="loading"><div class="spinner"></div>${t("loading_user_illusts", msg.page)}</div>`),
        );
    }
}

function buildUserCardHtml(user) {
    const avatarProxy = user.avatar
        ? `/proxy_image?url=${encodeURIComponent(user.avatar)}`
        : "";
    const avatarHtml = avatarProxy
        ? `<img class="user-avatar" src="${avatarProxy}" alt=""
                onerror="this.onerror=null; this.removeAttribute('src');">`
        : '<div class="user-avatar"></div>';

    const officialUrl = `https://www.pixiv.net/users/${user.id}`;
    const metaParts = [];
    if (user.region) metaParts.push(`🌍 ${escapeHtml(user.region)}`);
    if (user.total_follow_users)
        metaParts.push(`👥 ${formatNum(user.total_follow_users)}`);
    if (user.total_illusts) metaParts.push(`🎨 ${user.total_illusts}`);
    if (user.total_manga) metaParts.push(`📚 ${user.total_manga}`);
    if (user.is_accept_request === true) {
        metaParts.push(
            `<span style="color:var(--success)">${t("meta_accept_request_yes")}</span>`,
        );
    } else if (user.is_accept_request === false) {
        metaParts.push(
            `<span style="color:var(--text-tertiary)">${t("meta_accept_request_no")}</span>`,
        );
    }

    const followBtn = user.is_followed
        ? `<button class="follow-btn following" onclick="toggleFollow()">${t("following_btn")}</button>`
        : `<button class="follow-btn" onclick="toggleFollow()">${t("follow_btn")}</button>`;

    let commentHtml = "";
    if (Array.isArray(user.comment_parts) && user.comment_parts.length) {
        commentHtml = `<div class="user-comment">${renderCommentParts(user.comment_parts)}</div>`;
    } else if (user.comment) {
        commentHtml = `<div class="user-comment">${escapeHtml(user.comment).replace(/\n/g, "<br>")}</div>`;
    }

    return `
        <div class="user-card">
            ${avatarHtml}
            <div class="user-info">
                <div style="display:flex; align-items:center; gap:12px">
                    <div>
                        <a class="user-name" href="${officialUrl}" target="_blank" rel="noopener"
                           title="${t("th_user_name_link")}">${escapeHtml(user.name)}</a>
                        <span class="user-account">@${escapeHtml(user.account)} (UID: ${user.id})</span>
                    </div>
                    ${followBtn}
                </div>
                <div class="user-meta">${metaParts.join("")}</div>
                ${commentHtml}
            </div>
        </div>
        <div class="udetail-card-footer">
            <div class="search-pane-tabs" id="udetail-pane-tabs">
                <button class="search-pane-tab active" type="button" id="udetail-pane-tab-illust"
                    onclick="switchUserDetailPane('illust')"
                    data-i18n="search_pane_illust">${t("search_pane_illust")}</button>
                <button class="search-pane-tab" type="button" id="udetail-pane-tab-novel"
                    onclick="switchUserDetailPane('novel')"
                    data-i18n="search_pane_novel">${t("search_pane_novel")}</button>
            </div>
            <div class="cloud-section collapsed" id="cloud-udetail">
                <div class="cloud-header" data-cloud="udetail-tag-cloud" onclick="toggleCloud('cloud-udetail')">
                    <span data-i18n="label_tag_cloud">${t("label_tag_cloud")}</span>
                    <span class="cloud-toggle">
                        <img class="expand-icon" src="/ui_icons/expand.svg" alt="">
                    </span>
                </div>
                <div class="tag-cloud" id="udetail-tag-cloud"></div>
            </div>
        </div>`;
}

function renderUserHeaderOnly(user) {
    currentUserDetail = user;
    if (user.background_image_url) {
        const proxy = `/proxy_image?url=${encodeURIComponent(user.background_image_url)}`;
        document.body.style.setProperty("--user-bg", `url("${proxy}")`);
    } else {
        document.body.style.removeProperty("--user-bg");
    }
    applyUserBgVisibility();

    setEl("udetail-header", (el) => (el.innerHTML = buildUserCardHtml(user)));
    document.getElementById("btn-load-udetail").disabled = false;
}

function applyUserBgVisibility() {
    const activeTab = getActiveTab();
    const hasBg = !!(
        currentUserDetail && currentUserDetail.background_image_url
    );
    if (activeTab === "user-detail" && hasBg)
        document.body.classList.add("has-user-bg");
    else document.body.classList.remove("has-user-bg");
}

function applyUserDetailFilter() {
    const chipTags = [...filterSets["udetail-tag-cloud"]].map((x) =>
        x.toLowerCase(),
    );
    if (chipTags.length === 0) userDetailItems = userDetailAllItems.slice();
    else {
        userDetailItems = userDetailAllItems.filter((it) => {
            const s = (it.tags || []).join(" ").toLowerCase();
            return chipTags.every((k) => s.includes(k));
        });
    }
    renderTable("user-detail-list", userDetailItems);
}

function toggleFollow() {
    if (!currentUserDetail) return;
    const uid = currentUserDetail.id;
    const action = currentUserDetail.is_followed ? "unfollow" : "follow";
    send({ cmd: "follow_user", uid, action });
}

// ============ Comment parts rendering ============
function sanitizeUrl(url) {
    if (!url) return null;
    url = String(url).trim();
    if (/^https?:\/\//i.test(url)) return url;
    if (url.startsWith("/")) return "https://www.pixiv.net" + url;
    return null;
}

function renderCommentParts(parts) {
    if (!parts || !parts.length) return "";
    return parts
        .map((p) => {
            if (!p || typeof p !== "object") return "";
            if (p.type === "text") {
                return escapeHtml(p.value || "").replace(/\n/g, "<br>");
            }
            if (p.type === "link") {
                const href = sanitizeUrl(p.href);
                if (!href) return escapeHtml(p.text || p.href || "");
                const text = escapeHtml(p.text || p.href || "");
                return `<a href="${escapeHtml(href)}" target="_blank"
                       rel="noopener noreferrer" class="comment-link">${text}</a>`;
            }
            return "";
        })
        .join("");
}

function toggleShareMenu(ev) {
    if (ev) ev.stopPropagation();
    const menu = document.getElementById("share-menu");
    if (!menu) return;
    const isOpen = menu.style.display !== "none" && menu.style.display !== "";
    menu.style.display = isOpen ? "none" : "";
}

document.addEventListener("click", (e) => {
    const shareMenu = document.getElementById("share-menu");
    if (
        shareMenu &&
        shareMenu.style.display !== "none" &&
        shareMenu.style.display !== ""
    ) {
        if (
            !e.target.closest("#share-menu") &&
            !e.target.closest("#iv-share-btn")
        ) {
            shareMenu.style.display = "none";
        }
    }

    const extMenu = document.getElementById("ext-search-menu");
    if (
        extMenu &&
        extMenu.style.display !== "none" &&
        extMenu.style.display !== ""
    ) {
        if (
            !e.target.closest("#ext-search-menu") &&
            !e.target.closest("#search-ext-btn")
        ) {
            extMenu.style.display = "none";
        }
    }
});

function closeShareMenu() {
    const menu = document.getElementById("share-menu");
    if (menu) menu.style.display = "none";
}

function copyToClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(text);
    }
    return new Promise((resolve, reject) => {
        try {
            const ta = document.createElement("textarea");
            ta.value = text;
            ta.style.position = "fixed";
            ta.style.opacity = "0";
            document.body.appendChild(ta);
            ta.select();
            document.execCommand("copy");
            document.body.removeChild(ta);
            resolve();
        } catch (e) {
            reject(e);
        }
    });
}

function getCurrentIllustItem() {
    return ivState.items?.[ivState.idx] || null;
}

function copyIllustId() {
    const it = getCurrentIllustItem();
    if (!it) return;
    copyToClipboard(String(it.id))
        .then(() => toast(t("toast_share_copied"), "success"))
        .catch(() => toast(t("toast_clipboard_failed"), "error"));
    closeShareMenu();
}

function copyIllustUrl() {
    const it = getCurrentIllustItem();
    if (!it) return;
    copyToClipboard(`https://www.pixiv.net/artworks/${it.id}`)
        .then(() => toast(t("toast_share_copied"), "success"))
        .catch(() => toast(t("toast_clipboard_failed"), "error"));
    closeShareMenu();
}

function copyIllustDetail() {
    const it = getCurrentIllustItem();
    if (!it) return;
    const lines = [
        `${t("share_detail_title")}: ${it.title || ""}`,
        `${t("share_detail_author")}: ${it.author || ""}`,
        `${t("share_detail_date")}: ${it.date || ""}`,
        `${t("share_detail_url")}: https://www.pixiv.net/artworks/${it.id}`,
    ];
    copyToClipboard(lines.join("\n"))
        .then(() => toast(t("toast_share_copied"), "success"))
        .catch(() => toast(t("toast_clipboard_failed"), "error"));
    closeShareMenu();
}

// ============ Illust viewer ============
function getIllustPages(slim) {
    const pages = [];
    if (!slim) return pages;

    const pageCount = slim.page_count || 1;
    const metaPages = slim.meta_pages || [];
    const single = slim.meta_single_page || {};

    if (pageCount === 1 || metaPages.length === 0) {
        const primary =
            single.large_image_url || single.original_image_url || "";
        const fallback = single.original_image_url || primary;
        if (primary) pages.push({ primary, fallback });
    } else {
        for (const p of metaPages) {
            const im = p.image_urls || {};
            const primary = im.large || im.medium || "";
            const fallback = im.original || primary;
            if (primary) pages.push({ primary, fallback });
        }
    }
    return pages;
}

function openIllustViewer(containerId, idx) {
    const getter = tableItemGetters[containerId];
    if (!getter) return;
    openIllustViewerItems(getter(), idx, containerId);
}

function closeIllustViewer() {
    document.getElementById("illust-viewer-modal").classList.remove("show");
    const img = document.getElementById("iv-image");
    if (img) {
        img.onerror = null;
        img.src = "";
    }
}

// 在新标签页打开当前页原始尺寸图像（经本地代理，保证 pixiv 原图可访问）
function openImageInNewTab() {
    const page = ivState.pages[ivState.pageIdx];
    if (!page) return;
    const url = page.primary || page.fallback;
    if (!url) return;
    window.open(`/proxy_image?url=${encodeURIComponent(url)}`, "_blank");
}

function illustViewerPrev() {
    if (ivState.idx > 0) {
        ivState.idx--;
        renderIllustViewer();
    }
}

function illustViewerNext() {
    if (ivState.idx < ivState.items.length - 1) {
        ivState.idx++;
        renderIllustViewer();
    }
}

function illustViewerPagePrev() {
    if (ivState.pageIdx > 0) {
        ivState.pageIdx--;
        renderIvImage();
    }
}

function illustViewerPageNext() {
    if (ivState.pageIdx < ivState.pages.length - 1) {
        ivState.pageIdx++;
        renderIvImage();
    }
}

function sanitizeCaption(raw) {
    if (!raw) return "";
    if (!/<[a-zA-Z\/][^>]*>/.test(raw)) return raw;
    try {
        const parser = new DOMParser();
        const doc = parser.parseFromString(raw, "text/html");
        doc.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
        doc.querySelectorAll("p, div, li, h1, h2, h3, h4, h5, h6").forEach(
            (el) => el.insertAdjacentText("afterend", "\n"),
        );
        return (doc.body.textContent || "").replace(/\n{3,}/g, "\n\n").trim();
    } catch (e) {
        return raw;
    }
}

function renderIllustViewer() {
    const it = ivState.items[ivState.idx];
    if (!it) return;
    const slim = it._slim_illust || {};
    const user = slim.user || {};

    setEl(
        "iv-index",
        (el) =>
            (el.textContent = `${ivState.idx + 1} / ${ivState.items.length}`),
    );
    setEl("iv-prev", (el) => (el.disabled = ivState.idx <= 0));
    setEl(
        "iv-next",
        (el) => (el.disabled = ivState.idx >= ivState.items.length - 1),
    );

    ivState.pages = getIllustPages(slim);
    ivState.pageIdx = 0;
    renderIvImage();

    const titleEl = document.getElementById("iv-title");
    if (titleEl) {
        titleEl.textContent = it.title || "";
        titleEl.href = `https://www.pixiv.net/artworks/${it.id}`;
        titleEl.title = t("iv_open_pixiv");
    }

    let badges = "";
    if (it.is_new) badges += '<span class="badge new">NEW</span>';
    if (it.ai_generated) badges += '<span class="badge ai">AI</span>';
    if (it.restriction) {
        const cls = it.restriction.toLowerCase().replace("-", "");
        badges += `<span class="badge ${cls}">${it.restriction}</span>`;
    }

    const metaParts = [];
    if (it.date) metaParts.push(escapeHtml(it.date));
    metaParts.push(`${t("th_views")} ${formatNum(it.views)}`);
    metaParts.push(`${t("th_bookmarks")} ${formatNum(it.bookmarks)}`);
    metaParts.push(`${t("th_pages")} ${it.page_count || 1}`);
    setEl("iv-meta", (el) => (el.textContent = metaParts.join(" · ")));

    const tagsHtml = (it.tags || [])
        .map(
            (tag) =>
                `<span class="tag tag-clickable" data-action="tag-search"
               data-tag="${escapeHtml(tag)}"
               title="${t("tag_search_title")}">${escapeHtml(tag)}</span>`,
        )
        .join("");
    setEl("iv-tags", (el) => (el.innerHTML = tagsHtml));

    const captionParts = slim.caption_parts;
    const caption = sanitizeCaption(it.caption || slim.caption || "");
    setEl("iv-caption-text", (el) => {
        if (Array.isArray(captionParts) && captionParts.length) {
            el.innerHTML = renderCommentParts(captionParts);
        } else if (caption) {
            el.innerHTML = escapeHtml(caption).replace(/\n/g, "<br>");
        } else {
            el.innerHTML = `<span class="empty-hint">${t("iv_no_caption")}</span>`;
        }
    });
    setEl("iv-caption-wrap", (el) => (el.style.display = "none"));
    setEl("iv-caption-btn", (el) => el.classList.remove("expanded"));

    // 打开作品时从 Web Ajax 拉一次最新简介，替换本地列表里可能缺失的 caption
    ivCaptionId = String(it.id || "");
    if (ivCaptionId && isConnected) {
        send({ cmd: "illust_caption", id: ivCaptionId });
    }

    renderIvUser(user, it);
    renderIvActions(it);
    closeShareMenu();

    // 评论：切换作品时重新拉取
    ivCommentId = String(it.id || "");
    updateCommentComposer(it);
    setEl("iv-comment-input", (el) => (el.value = ""));
    setEl(
        "iv-comment-list",
        (el) =>
            (el.innerHTML = `<div class="empty-hint">${t("loading_comments")}</div>`),
    );
    setEl("iv-comments-count", (el) => (el.textContent = ""));
    if (ivCommentId && isConnected) {
        send({ cmd: "illust_comments", id: ivCommentId });
    }
}

function updateCommentComposer(it) {
    const slim = (it && it._slim_illust) || {};
    const closed = Number(slim.comment_access_control || 0) === 1;
    setEl("iv-comment-input", (el) => (el.disabled = closed));
    setEl("iv-comment-send", (el) => (el.disabled = closed));
    setEl(
        "iv-comment-hint",
        (el) => (el.style.display = closed ? "" : "none"),
    );
}

function renderIvComments(msg) {
    const container = document.getElementById("iv-comment-list");
    if (!container) return;
    const it = ivState.items?.[ivState.idx];
    // Ajax 表情贴图评论只有 stampId、没有文本，暂不解析贴图资源，直接过滤
    const comments = (msg.comments || []).filter(
        (c) => (c.comment || "").trim() !== "",
    );
    const selfUid = msg.self_uid;
    const slim = (it && it._slim_illust) || {};
    const authorId = (slim.user && slim.user.id) || (it && it.author_id);

    setEl(
        "iv-comments-count",
        (el) => (el.textContent = comments.length ? `(${comments.length})` : ""),
    );

    if (!comments.length) {
        container.innerHTML = `<div class="empty-hint">${t("iv_no_comments")}</div>`;
        return;
    }

    container.innerHTML = comments
        .map((c) => {
            const isMe =
                selfUid !== null &&
                selfUid !== undefined &&
                String(c.user_id) === String(selfUid);
            const isAuthor =
                authorId !== null &&
                authorId !== undefined &&
                String(c.user_id) === String(authorId);
            let badges = "";
            if (isMe) {
                badges += `<span class="iv-comment-badge me">${t("comment_badge_me")}</span>`;
            }
            if (isAuthor) {
                badges += `<span class="iv-comment-badge author">${t("comment_badge_author")}</span>`;
            }
            const avatar = c.avatar
                ? `<img class="iv-comment-avatar"
                     src="/proxy_image?url=${encodeURIComponent(c.avatar)}" alt=""
                     onerror="this.onerror=null;this.removeAttribute('src');">`
                : '<div class="iv-comment-avatar"></div>';
            const time = (c.create_date || "")
                .replace("T", " ")
                .slice(0, 16);
            const text = escapeHtml(c.comment || "").replace(/\n/g, "<br>");
            return `<div class="iv-comment">
                ${avatar}
                <div class="iv-comment-body">
                    <div class="iv-comment-head">
                        <span class="iv-comment-name">${escapeHtml(c.user_name || "")}</span>
                        ${badges}
                        <span class="iv-comment-time">${escapeHtml(time)}</span>
                    </div>
                    <div class="iv-comment-text">${text}</div>
                </div>
            </div>`;
        })
        .join("");
}

function submitComment() {
    const it = ivState.items?.[ivState.idx];
    const input = document.getElementById("iv-comment-input");
    if (!it || !input) return;
    const text = input.value.trim();
    if (!text) return toast(t("toast_need_comment"), "error");
    if (!isConnected) return toast(t("toast_no_connection"), "error");
    const slim = it._slim_illust || {};
    const authorId = (slim.user && slim.user.id) || it.author_id || 0;
    send({
        cmd: "post_comment",
        id: it.id,
        comment: text,
        author_id: authorId,
    });
    setEl("iv-comment-send", (el) => (el.disabled = true));
}

function handleCommentPosted(msg) {
    const it = ivState.items?.[ivState.idx];
    const input = document.getElementById("iv-comment-input");
    if (it && input) {
        const closed = !!(
            it._slim_illust && Number(it._slim_illust.comment_access_control || 0) === 1
        );
        setEl("iv-comment-send", (el) => (el.disabled = closed));
    }
    if (!msg.success) {
        toast(t("toast_comment_failed", msg.msg || ""), "error");
        return;
    }
    if (input) input.value = "";
    toast(t("toast_comment_sent"), "success");
    if (ivCommentId && String(msg.id) === ivCommentId && isConnected) {
        send({ cmd: "illust_comments", id: ivCommentId });
    }
}

function applyIllustCaption(caption, parts) {
    const hasParts = Array.isArray(parts) && parts.length;
    const text = sanitizeCaption(caption || "");
    if (!hasParts && !text) return;
    setEl("iv-caption-text", (el) => {
        if (hasParts) {
            el.innerHTML = renderCommentParts(parts);
        } else {
            el.innerHTML = escapeHtml(text).replace(/\n/g, "<br>");
        }
    });
}

function openNovelViewer(nid) {
    nvState.novel = null;
    setEl("nv-title", (el) => (el.textContent = "..."));
    setEl("nv-meta", (el) => (el.innerHTML = ""));
    setEl("nv-series", (el) => (el.innerHTML = ""));
    setEl("nv-tags", (el) => (el.innerHTML = ""));
    setEl(
        "nv-text",
        (el) =>
            (el.innerHTML = `<div class="loading"><div class="spinner"></div>${t("loading_novel")}</div>`),
    );
    setEl("nv-prev", (el) => (el.disabled = true));
    setEl("nv-next", (el) => (el.disabled = true));
    setEl("nv-series-btn", (el) => (el.disabled = true));
    document.getElementById("novel-viewer-modal").classList.add("show");
    send({ cmd: "novel_detail", id: nid });
}

function closeNovelViewer() {
    document.getElementById("novel-viewer-modal").classList.remove("show");
    closeNovelSeries();
}

function renderNovelDetail(novel) {
    nvState.novel = novel;
    nvState.prev = novel.prev_novel || null;
    nvState.next = novel.next_novel || null;
    nvState.seriesId = novel.series_id || null;
    nvState.seriesTitle = novel.series_title || "";

    const titleEl = document.getElementById("nv-title");
    if (titleEl) {
        titleEl.textContent = novel.title || "";
        titleEl.href = `https://www.pixiv.net/novel/show.php?id=${novel.id}`;
        titleEl.title = t("iv_open_pixiv");
    }

    const metaParts = [];
    if (novel.author) {
        if (novel.author_id) {
            metaParts.push(
                `<a href="#" class="user-link" data-action="open-user" data-uid="${novel.author_id}">${escapeHtml(novel.author)}</a>`,
            );
        } else {
            metaParts.push(escapeHtml(novel.author));
        }
    }
    if (novel.date) metaParts.push(escapeHtml(novel.date));
    if (novel.views)
        metaParts.push(`${t("th_views")}: ${formatNum(novel.views)}`);
    if (novel.bookmarks)
        metaParts.push(`${t("th_bookmarks")}: ${formatNum(novel.bookmarks)}`);
    if (novel.text_length)
        metaParts.push(`${t("novel_chars")}: ${formatNum(novel.text_length)}`);
    setEl("nv-meta", (el) => (el.innerHTML = metaParts.join(" · ")));

    if (novel.series_id) {
        setEl(
            "nv-series",
            (el) =>
                (el.innerHTML = `${t("novel_series_label")}: <a href="#" onclick="event.preventDefault(); openNovelSeries(); return false;">${escapeHtml(novel.series_title || "")}</a>`),
        );
    } else {
        setEl("nv-series", (el) => (el.innerHTML = ""));
    }

    setEl("nv-tags", (el) => {
        el.innerHTML = (novel.tags || [])
            .map(
                (tag) =>
                    `<span class="tag tag-clickable" data-action="tag-search" data-tag="${escapeHtml(tag)}">${escapeHtml(tag)}</span>`,
            )
            .join("");
    });

    setEl("nv-text", (el) => {
        const text = novel.text || "";
        el.innerHTML = text
            ? escapeHtml(text).replace(/\n/g, "<br>")
            : `<div class="empty-msg">${t("novel_no_text")}</div>`;
    });

    setEl("nv-prev", (el) => (el.disabled = !nvState.prev));
    setEl("nv-next", (el) => (el.disabled = !nvState.next));
    setEl("nv-series-btn", (el) => (el.disabled = !nvState.seriesId));
}

function novelViewerPrev() {
    if (nvState.prev && nvState.prev.id) openNovelViewer(nvState.prev.id);
}

function novelViewerNext() {
    if (nvState.next && nvState.next.id) openNovelViewer(nvState.next.id);
}

function openNovelSeries() {
    if (!nvState.seriesId) return;
    nsState.seriesId = nvState.seriesId;
    nsState.currentId = nvState.novel ? nvState.novel.id : null;
    setEl(
        "ns-title",
        (el) =>
            (el.textContent =
                t("novel_series_title") +
                (nvState.seriesTitle ? ` · ${nvState.seriesTitle}` : "")),
    );
    setEl(
        "ns-list",
        (el) =>
            (el.innerHTML = `<div class="loading"><div class="spinner"></div>${t("loading_novel_series")}</div>`),
    );
    document.getElementById("novel-series-modal").classList.add("show");
    send({ cmd: "novel_series", series_id: nvState.seriesId });
}

function closeNovelSeries() {
    document.getElementById("novel-series-modal").classList.remove("show");
}

function renderNovelSeries(items) {
    nsState.items = items || [];
    const container = document.getElementById("ns-list");
    if (!container) return;
    if (!nsState.items.length) {
        container.innerHTML = `<div class="empty-msg">${t("no_result")}</div>`;
        return;
    }
    container.innerHTML = nsState.items
        .map((it, idx) => {
            const isCurrent = it && it.id === nsState.currentId;
            const hasData =
                it && it.id && (it.title || it.date || it.text_length);
            if (!hasData) {
                return `<div class="novel-series-item empty">
                    <div class="novel-series-order">${idx + 1}</div>
                    <div class="novel-series-info">
                        <div class="novel-series-name restricted">
                            ${t("novel_restricted")}
                        </div>
                    </div>
                </div>`;
            }
            return `<div class="novel-series-item ${isCurrent ? "current" : ""}"
                    onclick="onSeriesItemClick(${idx})">
                <div class="novel-series-order">${idx + 1}</div>
                <div class="novel-series-info">
                    <div class="novel-series-name">${escapeHtml(it.title || "")}</div>
                    <div class="novel-series-meta">
                        ${escapeHtml(it.date || "")} · ${t("novel_chars")}: ${formatNum(it.text_length || 0)}
                    </div>
                </div>
            </div>`;
        })
        .join("");
}

function onSeriesItemClick(idx) {
    const it = nsState.items[idx];
    if (!it || !it.id || it.id === nsState.currentId) return;
    closeNovelSeries();
    openNovelViewer(it.id);
}

function renderIvUser(user, it) {
    const container = document.getElementById("iv-user-card");
    if (!container) return;

    const uid = user.id || it.author_id;
    const name = user.name || it.author || "";
    const account = user.account || it.author_account || "";
    const avatar =
        (user.profile_image_urls && user.profile_image_urls.medium) ||
        it.author_avatar ||
        "";

    const avatarHtml = avatar
        ? `<img class="iv-user-avatar"
                src="/proxy_image?url=${encodeURIComponent(avatar)}"
                alt=""
                onerror="this.onerror=null; this.removeAttribute('src');">`
        : '<div class="iv-user-avatar"></div>';

    const nameHtml = uid
        ? `<a class="iv-user-name" href="#" data-action="open-user"
               data-uid="${uid}" title="${t("th_author_link")}">${escapeHtml(name)}</a>`
        : `<span class="iv-user-name">${escapeHtml(name)}</span>`;

    const accountHtml = account
        ? `<div class="iv-user-account">@${escapeHtml(account)}</div>`
        : "";

    container.innerHTML = `
        ${avatarHtml}
        <div class="iv-user-info">
            ${nameHtml}
            ${accountHtml}
        </div>`;
}

function renderIvActions(it) {
    const btn = document.getElementById("iv-bookmark-btn");
    const label = document.getElementById("iv-bookmark-label");
    if (!btn || !label) return;
    const marked = !!it.is_bookmarked;
    btn.classList.toggle("active", marked);
    label.textContent = marked
        ? t("btn_pixiv_bookmarked")
        : t("btn_pixiv_bookmark");
}

function toggleIllustBookmark() {
    const it = ivState.items?.[ivState.idx];
    if (!it) return;
    send({
        cmd: "bookmark_toggle",
        id: it.id,
        action: it.is_bookmarked ? "delete" : "add",
    });
}

function updateBookmarkState(id, marked) {
    const key = String(id);
    if (ivState && Array.isArray(ivState.items)) {
        ivState.items.forEach((it) => {
            if (it && String(it.id) === key) it.is_bookmarked = marked;
        });
        const cur = ivState.items[ivState.idx];
        if (cur) renderIvActions(cur);
    }
    const seen = new Set();
    Object.values(tableItemGetters).forEach((fn) => {
        let arr = null;
        try {
            arr = fn();
        } catch (e) {
            return;
        }
        if (!Array.isArray(arr) || seen.has(arr)) return;
        seen.add(arr);
        arr.forEach((it) => {
            if (it && String(it.id) === key) it.is_bookmarked = marked;
        });
    });
}

function handleBookmarkResult(msg) {
    if (!msg.success) {
        toast(t("toast_bookmark_failed", msg.msg || ""), "error");
        return;
    }
    const marked = msg.action === "add";
    updateBookmarkState(msg.id, marked);
    toast(
        marked ? t("toast_bookmark_added") : t("toast_bookmark_removed"),
        "success",
    );
}

function downloadCurrentIllust() {
    const it = ivState.items?.[ivState.idx];
    if (!it) return;
    const url =
        it.type === "novel"
            ? `https://www.pixiv.net/novel/show.php?id=${it.id}`
            : `https://www.pixiv.net/artworks/${it.id}`;
    const entry = { url };
    if (it._slim_illust) entry.metadata = { illust: it._slim_illust };
    send({ cmd: "add_items", items: [entry] });
    toast(t("toast_download_added"), "success");
}

function downloadCurrentNovel() {
    const novel = nvState.novel;
    if (!novel || !novel.id) return;
    send({
        cmd: "add_items",
        items: [
            {
                url: `https://www.pixiv.net/novel/show.php?id=${novel.id}`,
            },
        ],
    });
    toast(t("toast_download_added"), "success");
}

function renderIvImage() {
    const img = document.getElementById("iv-image");
    if (!img) return;
    const page = ivState.pages[ivState.pageIdx];

    if (page) {
        img.onerror = function () {
            if (
                page.fallback &&
                page.fallback !== page.primary &&
                img.dataset.triedFallback !== "1"
            ) {
                img.dataset.triedFallback = "1";
                img.src = `/proxy_image?url=${encodeURIComponent(page.fallback)}`;
            } else {
                img.onerror = null;
                img.style.display = "none";
            }
        };
        img.dataset.triedFallback = "0";
        img.src = `/proxy_image?url=${encodeURIComponent(page.primary)}`;
        img.style.display = "";
    } else {
        img.onerror = null;
        img.removeAttribute("src");
        img.style.display = "none";
    }

    const nav = document.getElementById("iv-page-nav");
    if (!nav) return;
    if (ivState.pages.length > 1) {
        nav.style.display = "flex";
        setEl(
            "iv-page-index",
            (el) =>
                (el.textContent = `${ivState.pageIdx + 1} / ${ivState.pages.length}`),
        );
        setEl("iv-page-prev", (el) => (el.disabled = ivState.pageIdx <= 0));
        setEl(
            "iv-page-next",
            (el) => (el.disabled = ivState.pageIdx >= ivState.pages.length - 1),
        );
    } else {
        nav.style.display = "none";
    }
}

// Keyboard shortcuts for viewer
function isEditableTarget(target) {
    if (!target) return false;
    const tag = (target.tagName || "").toUpperCase();
    return (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target.isContentEditable
    );
}

document.addEventListener("keydown", (e) => {
    const modal = document.getElementById("illust-viewer-modal");
    if (!modal || !modal.classList.contains("show")) return;

    if (e.key === "Escape") {
        closeIllustViewer();
        return;
    }
    // 输入框/文本域内方向键保留给光标移动，不触发查看器热键
    if (isEditableTarget(e.target)) return;
    if (e.key === "PageUp") {
        illustViewerPagePrev();
        e.preventDefault();
    } else if (e.key === "PageDown") {
        illustViewerPageNext();
        e.preventDefault();
    } else if (e.key === "ArrowLeft" && !e.shiftKey) illustViewerPrev();
    else if (e.key === "ArrowRight" && !e.shiftKey) illustViewerNext();
    else if (e.key === "ArrowLeft" && e.shiftKey) illustViewerPagePrev();
    else if (e.key === "ArrowRight" && e.shiftKey) illustViewerPageNext();
});

document.addEventListener("click", (e) => {
    const modal = document.getElementById("illust-viewer-modal");
    if (modal && modal.classList.contains("show") && e.target === modal) {
        closeIllustViewer();
    }
});

// ============ Queue / download tab ============
function toggleDownloadItems() {
    dlItemsExpanded = !dlItemsExpanded;
    setEl(
        "dl-items-wrap",
        (el) => (el.style.display = dlItemsExpanded ? "flex" : "none"),
    );
    const btn = document.getElementById("btn-toggle-items");
    if (btn) btn.classList.toggle("expanded", dlItemsExpanded);
    if (dlItemsExpanded) renderQueueItems();
}

// Queue items are pushed very often while downloading (byte-level
// progress), so renders are coalesced into one animation frame.
// 下载中进度推送很频繁，渲染合并到下一帧，避免整表反复重建。
let queueItemsRenderQueued = false;

function scheduleQueueItemsRender() {
    if (queueItemsRenderQueued) return;
    queueItemsRenderQueued = true;
    requestAnimationFrame(() => {
        queueItemsRenderQueued = false;
        if (dlItemsExpanded) renderQueueItems();
    });
}

function updateQueueItemsCount() {
    setEl("dl-items-count", (el) => (el.textContent = `(${queueItems.length})`));
}

function renderQueueItems() {
    const list = document.getElementById("dl-items-list");
    updateQueueItemsCount();
    if (!list) return;

    if (!queueItems.length) {
        list.innerHTML = `<div class="empty-msg" style="padding:20px">${t("no_result")}</div>`;
        return;
    }

    list.innerHTML = queueItems
        .map((it) => {
            const pid = it.pid || "—";
            const title = it.title || "";
            const titleHtml = title
                ? `<a href="https://www.pixiv.net/artworks/${pid}"
                  target="_blank" rel="noopener" class="dl-item-title"
                  title="${escapeHtml(title)}">${escapeHtml(title)}</a>`
                : `<span class="dl-item-title empty">—</span>`;

            const status = it.status || "pending";
            const stage = it.stage || "";
            let statusText = t(`dl_item_status_${status}`) || status;
            if (status === "processing" && stage) {
                statusText = t(`dl_stage_${stage}`) || statusText;
            }
            const statusClass =
                status === "processing"
                    ? "processing"
                    : status === "success"
                      ? "success"
                      : status === "failed"
                        ? "failed"
                        : "";

            const progress = it.progress || 0;
            const progressClass =
                status === "success"
                    ? "success"
                    : status === "failed"
                      ? "failed"
                      : "";
            const errorAttr = it.error
                ? ` class="dl-item-error" title="${escapeHtml(it.error)}"`
                : "";

            return `<div class="dl-item">
            <span class="dl-item-pid">${pid}</span>
            ${titleHtml}
            <span class="dl-item-status ${statusClass}"${errorAttr}>
                ${escapeHtml(statusText)}
            </span>
            <div class="dl-item-progress ${progressClass}">
                <div class="dl-item-progress-bar">
                    <div class="dl-item-progress-fill"
                         style="width:${Math.min(100, Math.max(0, progress))}%"></div>
                </div>
                <span class="dl-item-progress-text">${progress}%</span>
            </div>
        </div>`;
        })
        .join("");
}

function onUgoiraFormatChange() {
    const v = document.getElementById("dl-ugoira-format")?.value;
    if (!v) return;
    send({ cmd: "save_config", data: { "download.ugoira_format": v } });
}

function onThreadsChange() {
    const v = Math.max(
        1,
        Math.min(
            Math.max(1, logicalCpuCount),
            parseInt(document.getElementById("dl-threads").value) || 1,
        ),
    );
    document.getElementById("dl-threads").value = v;
    send({ cmd: "save_config", data: { "download.parallel_workers": v } });
}

function stopQueue() {
    send({ cmd: "stop_queue" });
}

function clearQueue() {
    if (confirm(t("toast_confirm_clear"))) send({ cmd: "clear_queue" });
}

// ============ Add task modal ============
function openAddTaskModal() {
    const modal = document.getElementById("add-task-modal");
    if (modal) modal.classList.add("show");
    switchAddTaskTab("manual");
}

function closeAddTaskModal() {
    const modal = document.getElementById("add-task-modal");
    if (modal) modal.classList.remove("show");
    setEl("bookmark-preview", (el) => (el.innerHTML = ""));
    parsedBookmarkUrls = [];
    const btn = document.getElementById("bookmark-add-btn");
    if (btn) btn.disabled = true;
}

function switchAddTaskTab(tab) {
    const tabs = document.querySelectorAll(".add-task-tab");
    tabs.forEach((el) => el.classList.remove("active"));
    document
        .querySelectorAll(".add-task-pane")
        .forEach((el) => el.classList.remove("active"));
    if (tab === "manual" && tabs[0]) tabs[0].classList.add("active");
    else if (tab === "bookmark" && tabs[1]) tabs[1].classList.add("active");
    const pane = document.getElementById("add-task-" + tab);
    if (pane) pane.classList.add("active");
}

function addSingleUrl() {
    const url = document.getElementById("manual-url").value.trim();
    if (!url) return toast(t("toast_need_url"), "error");
    send({ cmd: "add_items", items: [{ url }] });
    document.getElementById("manual-url").value = "";
    closeAddTaskModal();
}

function addBatchUrls() {
    const text = document.getElementById("manual-batch").value.trim();
    if (!text) return toast(t("toast_need_urls"), "error");
    const urls = text
        .split("\n")
        .map((s) => s.trim())
        .filter((s) => s);
    send({ cmd: "add_items", items: urls.map((u) => ({ url: u })) });
    document.getElementById("manual-batch").value = "";
    closeAddTaskModal();
}

function parseBookmark() {
    const fi = document.getElementById("bookmark-file");
    if (!fi.files.length) return toast(t("toast_select_file"), "error");
    const reader = new FileReader();
    reader.onload = (e) =>
        send({ cmd: "parse_bookmark", html: e.target.result });
    reader.readAsText(fi.files[0], "utf-8");
}

function renderBookmarkPreview(urls) {
    parsedBookmarkUrls = urls;
    setEl(
        "bookmark-preview",
        (el) =>
            (el.innerHTML = urls
                .map(
                    (u) =>
                        `<div style="padding:4px 0; border-bottom:1px solid var(--border)">${escapeHtml(u)}</div>`,
                )
                .join("")),
    );
    const btn = document.getElementById("bookmark-add-btn");
    if (btn) btn.disabled = urls.length === 0;
    toast(t("toast_parsed", urls.length), "success");
}

function addBookmarkUrls() {
    if (!parsedBookmarkUrls.length) return;
    send({
        cmd: "add_items",
        items: parsedBookmarkUrls.map((u) => ({ url: u })),
    });
    closeAddTaskModal();
}

// ============ Account ============
function loadAccount(forceRefresh) {
    if (!forceRefresh && currentAccountProfile) {
        // 已有资料时先渲染，避免进入账户页时先闪 loading
        renderAccount(currentAccountProfile);
    } else {
        setEl(
            "account-header",
            (el) =>
                (el.innerHTML = `<div class="loading"><div class="spinner"></div>${t("loading_account")}</div>`),
        );
    }
    send({ cmd: forceRefresh ? "refresh_account" : "get_account" });
    send({ cmd: "list_accounts" });
}

function loadAccountLists() {
    // 进入账户页自动加载：关注列表默认展示，收藏列表后台拉取
    if (!followingItems.length) {
        loadFollowing();
    } else {
        showAccountList("following");
    }
    const bm =
        currentAccountProfile && currentAccountProfile.bookmarks
            ? currentAccountProfile.bookmarks
            : [];
    if (!bm.length) {
        const list = document.getElementById("account-bookmarks");
        if (list) {
            list.innerHTML = `<div class="loading"><div class="spinner"></div>${t("loading_bookmarks")}</div>`;
            send({ cmd: "load_bookmarks" });
        }
    }
}

function renderAccount(profile) {
    const container = document.getElementById("account-header");
    if (!container) return;
    if (!profile || !profile.id) {
        container.innerHTML = `<div class="empty-msg">${t("account_load_failed")}</div>`;
        return;
    }

    const avatarHtml = profile.avatar
        ? `<img class="account-avatar"
                src="/proxy_image?url=${encodeURIComponent(profile.avatar)}"
                alt=""
                onerror="this.onerror=null; this.removeAttribute('src');">`
        : '<div class="account-avatar"></div>';

    let rtPreview = "",
        rtFull = "",
        psFull = "",
        csrfFull = "";
    try {
        const cur = currentAccounts.find((a) => a.is_current);
        if (cur) {
            rtFull = cur.refresh_token || "";
            rtPreview = cur.refresh_token_preview || "";
            psFull = cur.phpsessid || "";
            csrfFull = cur.csrf_token || "";
        }
    } catch (e) {}

    const rtHtml = rtPreview
        ? `<div class="account-token" title="${escapeHtml(rtFull)}">
              <span class="account-token-label">${t("account_refresh_token")}:</span>
              <code class="account-token-value">${escapeHtml(rtPreview)}</code>
              <button class="secondary account-token-btn"
                      onclick="copyRefreshToken()">${t("btn_copy")}</button>
           </div>`
        : "";

    const psHtml = `
        <div class="account-phpsessid">
            <span class="account-token-label">${t("settings_phpsessid")}</span>
            <input type="text" id="account-phpsessid-input"
                   value="${escapeHtml(psFull)}"
                   data-i18n-placeholder="phpsessid_ph">
            <button class="secondary account-token-btn"
                    onclick="savePhpsessid()">${t("btn_save")}</button>
        </div>
        <div class="account-phpsessid">
            <span class="account-token-label">${t("account_csrf_token")}</span>
            <input type="text" id="account-csrf-input"
                   value="${escapeHtml(csrfFull)}"
                   data-i18n-placeholder="csrf_ph">
            <button class="secondary account-token-btn"
                    onclick="savePhpsessid()">${t("btn_save")}</button>
        </div>`;

    let commentHtml = "";
    if (Array.isArray(profile.comment_parts) && profile.comment_parts.length) {
        commentHtml = `<div class="account-comment">${renderCommentParts(profile.comment_parts)}</div>`;
    } else if (profile.comment) {
        commentHtml = `<div class="account-comment">${escapeHtml(profile.comment).replace(/\n/g, "<br>")}</div>`;
    }

    container.innerHTML = `
        <div class="account-card">
            ${avatarHtml}
            <div class="account-info">
                <div>
                    <a class="account-name"
                       href="https://www.pixiv.net/users/${profile.id}"
                       target="_blank" rel="noopener">
                        ${escapeHtml(profile.name || "")}
                    </a>
                    <span class="account-account">@${escapeHtml(profile.account || "")}</span>
                </div>
                <div class="account-stats">
                    <div class="account-stat">
                        <span class="num">${formatNum(profile.total_illusts || 0)}</span>
                        <span class="lbl">${t("meta_illusts")}</span>
                    </div>
                    <div class="account-stat">
                        <span class="num">${formatNum(profile.total_follow_users || 0)}</span>
                        <span class="lbl">${t("meta_following")}</span>
                    </div>
                    <div class="account-stat">
                        <span class="num">${formatNum(profile.total_illust_bookmarks_public || 0)}</span>
                        <span class="lbl">${t("account_bookmarks_short")}</span>
                    </div>
                </div>
                ${commentHtml}
                ${rtHtml}
                ${psHtml}
            </div>
        </div>`;
}

function renderAccountList(accounts, currentIndex) {
    const container = document.getElementById("account-list");
    if (!container) return;
    if (!accounts.length) {
        container.innerHTML = `<div class="empty-msg">${t("no_result")}</div>`;
        return;
    }
    const rows = accounts
        .map((a) => {
            const avatarHtml = a.avatar
                ? `<img class="account-list-avatar"
                    src="/proxy_image?url=${encodeURIComponent(a.avatar)}"
                    alt=""
                    onerror="this.onerror=null; this.removeAttribute('src');">`
                : '<div class="account-list-avatar"></div>';
            const isCurrent = a.is_current;
            const actions = isCurrent
                ? `<span class="badge ai">${t("account_current")}</span>`
                : `<button class="secondary" onclick="switchAccount(${a.index})">${t("account_switch")}</button>
               <button class="secondary" onclick="removeAccount(${a.index})">${t("account_remove")}</button>`;
            return `<tr class="${isCurrent ? "selected" : ""}">
            <td style="width:44px">${avatarHtml}</td>
            <td>${a.id || "?"}</td>
            <td>${escapeHtml(a.name || "")}</td>
            <td style="color:var(--text-tertiary)">${escapeHtml(a.account || "")}</td>
            <td style="text-align:right">${actions}</td>
        </tr>`;
        })
        .join("");
    container.innerHTML = `<table>
        <thead><tr>
            <th></th><th>${t("th_uid")}</th><th>${t("th_name")}</th>
            <th>${t("th_account")}</th><th style="text-align:right"></th>
        </tr></thead>
        <tbody>${rows}</tbody>
    </table>`;
}

function renderFollowingList(items) {
    followingItems = items;
    renderTable("following-list", followingItems, {
        selectable: false,
        avatarField: "avatar",
    });
}

function renderBookmarksList(items) {
    if (currentAccountProfile) currentAccountProfile.bookmarks = items;
    renderTable("account-bookmarks", items, { selectable: false });
}

function showAccountList(tab) {
    const panel = document.getElementById("account-lists-panel");
    if (!panel) return;
    panel.style.display = "";
    document
        .querySelectorAll("#account-list-tabs .search-pane-tab")
        .forEach((b) => b.classList.remove("active"));
    document
        .querySelectorAll("#account-lists-panel .account-list-pane")
        .forEach((p) => p.classList.remove("active"));
    document
        .getElementById(`account-list-tab-${tab}`)
        ?.classList.add("active");
    document
        .getElementById(`account-list-${tab}-pane`)
        ?.classList.add("active");
}

function switchAccountListTab(tab) {
    if (tab !== "following" && tab !== "bookmarks") return;
    // 切换标签页即刷新对应列表
    if (tab === "following") loadFollowing();
    else loadBookmarks();
}

function hideAccountLists() {
    const p = document.getElementById("account-lists-panel");
    if (p) p.style.display = "none";
}

function loadFollowing() {
    const list = document.getElementById("following-list");
    if (!list) return;
    showAccountList("following");
    list.innerHTML = `<div class="loading"><div class="spinner"></div>${t("loading_following")}</div>`;
    send({ cmd: "load_following" });
}

function loadBookmarks() {
    const list = document.getElementById("account-bookmarks");
    if (!list) return;
    showAccountList("bookmarks");
    list.innerHTML = `<div class="loading"><div class="spinner"></div>${t("loading_bookmarks")}</div>`;
    send({ cmd: "load_bookmarks" });
}

function switchAccount(index) {
    send({ cmd: "switch_account", index });
}

function removeAccount(index) {
    if (!confirm(t("account_remove_confirm"))) return;
    send({ cmd: "remove_account", index });
}

function copyRefreshToken() {
    try {
        const cur = currentAccounts.find((a) => a.is_current);
        if (!cur || !cur.refresh_token) return;
        navigator.clipboard
            .writeText(cur.refresh_token)
            .then(() => toast(t("toast_token_copied"), "success"))
            .catch(() => toast(t("toast_clipboard_failed"), "error"));
    } catch (e) {
        toast(t("toast_clipboard_failed"), "error");
    }
}

function savePhpsessid() {
    const input = document.getElementById("account-phpsessid-input");
    const csrfInput = document.getElementById("account-csrf-input");
    if (!input && !csrfInput) return;
    const payload = { cmd: "update_phpsessid" };
    if (input) payload.phpsessid = input.value.trim();
    if (csrfInput) payload.csrf_token = csrfInput.value.trim();
    send(payload);
}

function openAddAccountModal() {
    const modal = document.getElementById("add-account-modal");
    if (!modal) return;
    setEl("new-account-token", (el) => (el.value = ""));
    setEl("new-account-phpsessid", (el) => (el.value = ""));
    modal.classList.add("show");
}

function closeAddAccountModal() {
    const modal = document.getElementById("add-account-modal");
    if (modal) modal.classList.remove("show");
}

function submitAddAccount() {
    const rtInput = document.getElementById("new-account-token");
    const psInput = document.getElementById("new-account-phpsessid");
    if (!rtInput) return;
    const rt = rtInput.value.trim();
    const ps = psInput ? psInput.value.trim() : "";
    if (!rt) return toast(t("toast_need_token"), "error");
    toast(t("account_validating"), "");
    send({ cmd: "add_account", refresh_token: rt, phpsessid: ps });
}

// ============ Config ============
const CONFIG_KEYS = [
    "download.dir",
    "download.parallel_workers",
    "download.delay",
    "download.max_retries",
    "download.metadata_cache",
    "download.overwrite_existing",
    "download.ugoira_format",
    "download.filename_template",
    "api.request_delay",
    "api.parallel_requests",
    "api.max_results",
    "api.web_ajax_mode",
    "preferences.language",
    "preferences.theme",
    "network.proxy",
    "network.port_start",
];

let configSaveTimer = null;

function getDotted(obj, path) {
    return path
        .split(".")
        .reduce((o, k) => (o && o[k] !== undefined ? o[k] : undefined), obj);
}

function fillConfig(cfg) {
    CONFIG_KEYS.forEach((k) => {
        const el = document.getElementById("cfg-" + k);
        if (!el) return;
        const val = getDotted(cfg, k);
        if (val === undefined) return;
        if (el.type === "checkbox") el.checked = !!val;
        else el.value = val;
    });

    const prefLang = getDotted(cfg, "preferences.language");
    if (
        prefLang &&
        (prefLang === "zh-CN" || prefLang === "en") &&
        prefLang !== currentLang
    ) {
        currentLang = prefLang;
        localStorage.setItem("nagato_lang", currentLang);
        applyI18n();
        renderTokenHelp();
    }
    const prefTheme = getDotted(cfg, "preferences.theme");
    if (prefTheme) applyTheme(prefTheme);

    // 下载 tab 里的动图格式也要同步
    const ugoiraFmt = getDotted(cfg, "download.ugoira_format");
    if (ugoiraFmt) {
        setEl("dl-ugoira-format", (el) => (el.value = ugoiraFmt));
    }
}

function scheduleConfigSave() {
    if (configSaveTimer) clearTimeout(configSaveTimer);
    configSaveTimer = setTimeout(() => saveConfig(true), 700);
}

function saveConfig(silent = false) {
    const data = {};
    CONFIG_KEYS.forEach((k) => {
        const el = document.getElementById("cfg-" + k);
        if (!el) return;
        if (el.type === "checkbox") data[k] = el.checked;
        else if (el.type === "number") {
            const v = parseFloat(el.value);
            data[k] = isNaN(v) ? 0 : v;
        } else data[k] = el.value;
    });
    send({ cmd: "save_config", data });

    const lang = getDotted(data, "preferences.language");
    if (lang === "zh-CN" || lang === "en") {
        switchLanguage(lang);
    }
    if (!silent) toast(t("toast_config_saved"), "success");
}

document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    // 回到前台：如果连接不是 OPEN，立刻重连（不等 2 秒退避）
    if (
        !ws ||
        ws.readyState === WebSocket.CLOSED ||
        ws.readyState === WebSocket.CLOSING
    ) {
        if (reconnectTimer) {
            clearTimeout(reconnectTimer);
            reconnectTimer = null;
        }
        connect();
    }
});

function bindConfigAutoSave() {
    CONFIG_KEYS.forEach((k) => {
        const el = document.getElementById("cfg-" + k);
        if (!el) return;
        const tag = el.tagName.toLowerCase();
        const type = (el.type || "").toLowerCase();
        if (tag === "select" || type === "checkbox") {
            el.addEventListener("change", scheduleConfigSave);
        } else {
            el.addEventListener("input", scheduleConfigSave);
            el.addEventListener("change", scheduleConfigSave);
        }
    });
}

// ============ Test / latency / token help ============
function testLogin() {
    send({ cmd: "login" });
}

function testLatency() {
    toast(t("toast_latency_testing"), "");
    send({ cmd: "test_latency" });
}

function showTokenHelp() {
    document.getElementById("token-help-modal").classList.add("show");
}

function closeTokenHelp() {
    document.getElementById("token-help-modal").classList.remove("show");
}

// ============ UI state ============
let uiStateSaveTimer = null;

function scheduleUiStateSave() {
    if (uiStateSaveTimer) clearTimeout(uiStateSaveTimer);
    uiStateSaveTimer = setTimeout(saveUiState, 500);
}

function saveUiState() {
    send({ cmd: "save_ui_state", state: { active_tab: getActiveTab() } });
}
function isExpired(fetchedAt, hours = 4) {
    if (!fetchedAt) return true;
    return Date.now() - fetchedAt > hours * 3600 * 1000;
}

function isRankingExpired(fetchedAt) {
    if (!fetchedAt) return true;
    const nowJST = Date.now() + 9 * 3600 * 1000;
    const todayNoonJST =
        Math.floor(nowJST / 86400000) * 86400000 + 12 * 3600 * 1000;
    const lastNoonJST =
        nowJST >= todayNoonJST ? todayNoonJST : todayNoonJST - 86400000;
    const fetchedJST = fetchedAt + 9 * 3600 * 1000;
    return fetchedJST < lastNoonJST;
}

function restoreUiState(state) {
    if (!state) return;

    // Ranking
    if (state.ranking) {
        const r = state.ranking;
        rankingFetchedAt = r.fetched_at || 0;
        rankingCurrentMode = r.mode || "day";
        rankingCurrentDate = r.date || "";
        rankingShownMode = r.mode || "";
        rankingShownDate = r.date || "";
        if (r.items?.length) {
            rankingItemsAll = r.items;
            rankingItems = rankingItemsAll.slice();
            buildTagCloud(
                "ranking-tag-cloud",
                rankingItems,
                "filterRankingByTags",
            );
            renderTable("ranking-list", rankingItems);
        }
        updateRankingTabsUI();
    }

    // Follow
    if (state.follow) {
        const f = state.follow;
        followFetchedAt = f.fetched_at || 0;
        followItemsAll = f.items || [];
        followItems = followItemsAll.slice();
        followCurrentOffset = f.offset || 0;
        if (f.restrict)
            setEl("follow-restrict", (el) => {
                el.addEventListener("change", () => {
                    setRoute("followed_new", {
                        restrict: el.value,
                        offset: followCurrentOffset,
                    });
                });
            });
        if (followItemsAll.length) {
            buildTagCloud(
                "follow-tag-cloud",
                followItems,
                "applyFollowFilter",
                "tags",
            );
            buildTagCloud(
                "follow-author-cloud",
                followItems,
                "applyFollowFilter",
                "author",
            );
            renderTable("follow-list", followItems);
        }
    }

    // Search
    if (state.search) {
        const s = state.search;
        const mode = s.mode === "novel" ? "novel" : "illust";
        searchCurrentTag = s.tag || "";
        searchTotal = (s.header && s.header.total) || 0;
        searchNovelTotal =
            (s.header && s.header.novel_total) || s.novel_total || 0;
        searchTagPixpedia = (s.header && s.header.tag_pixpedia) || null;
        searchRelatedTags = (s.header && s.header.related_tags) || [];
        searchIllustItemsRaw = s.illust_items || [];
        searchNovelItemsRaw = s.novel_items || [];
        searchIllustItems = searchIllustItemsRaw.slice();
        searchNovelItems = searchNovelItemsRaw.slice();

        setEl("search-mode", (el) => (el.value = mode));
        onSearchModeChange();

        // 恢复后同步 key，确保刷新页面 / 进入 #search/tag=X 时不会重复请求
        searchDataKey = computeSearchKey(
            s.tag || "",
            s.target || "exact_match_for_tags",
            s.sort || "date_desc",
            s.page || 1,
            s.pages || 1,
            mode,
        );

        const prefix = mode === "novel" ? "nsearch-" : "search-";
        if (s.tag) setEl("search-tag", (el) => (el.value = s.tag));
        if (s.sort) setEl(prefix + "sort", (el) => (el.value = s.sort));
        if (s.target) setEl(prefix + "target", (el) => (el.value = s.target));
        if (s.page) setEl(prefix + "page", (el) => (el.value = s.page));
        if (s.pages) setEl(prefix + "pages", (el) => (el.value = s.pages));
        if (s.duration)
            setEl(prefix + "duration", (el) => (el.value = s.duration));
        if (s.start_date)
            setEl(prefix + "start-date", (el) => (el.value = s.start_date));
        if (s.end_date)
            setEl(prefix + "end-date", (el) => (el.value = s.end_date));
        if (mode === "novel") {
            if (s.lang) setEl("nsearch-lang", (el) => (el.value = s.lang));
            setEl("nsearch-min-chars", (el) => (el.value = s.min_chars || 0));
            setEl("nsearch-max-chars", (el) => (el.value = s.max_chars || 0));
        }
        onDurationChange();
        onNovelDurationChange();

        if (searchIllustItemsRaw.length || searchNovelItemsRaw.length) {
            renderSearchHeaderCard();
            renderTable("search-list-illust", searchIllustItems);
            renderTable("search-list-novel", searchNovelItems);
            setEl("search-pane-tabs", (el) => (el.style.display = ""));
            switchSearchPane(s.pane || mode);
        }
    }

    // Recommend
    if (state.recommend?.items?.length) {
        recommendItemsAll = state.recommend.items;
        recommendItems = recommendItemsAll.slice();
        renderTable("recommend-list", recommendItems);
        buildTagCloud(
            "recommend-tag-cloud",
            recommendItemsAll,
            "applyRecommendFilter",
        );
    }

    // User detail
    if (state.user_detail?.uid && state.user_detail?.user) {
        userDetailUid = state.user_detail.uid;
        currentUserDetail = state.user_detail.user;
        renderUserHeaderOnly(currentUserDetail);
        userDetailAllItems = state.user_detail.items || [];
        userDetailItems = userDetailAllItems.slice();
        userDetailNovelAll = state.user_detail.novel_items || [];
        userDetailNovel = userDetailNovelAll.slice();
        switchUserDetailPane(state.user_detail.pane || "illust");
        if (userDetailItems.length) {
            buildTagCloud(
                "udetail-tag-cloud",
                userDetailItems,
                "applyUserDetailFilter",
            );
            renderTable("user-detail-list", userDetailItems);
        }
        renderTable("user-detail-novel-list", userDetailNovel);
    }
}

// ============ Utilities ============
function formatNum(n) {
    return (n || 0).toLocaleString();
}
function truncate(s, n) {
    return !s ? "" : s.length > n ? s.slice(0, n) + "..." : s;
}
function escapeHtml(s) {
    if (!s) return "";
    return String(s).replace(
        /[&<>"']/g,
        (c) =>
            ({
                "&": "&amp;",
                "<": "&lt;",
                ">": "&gt;",
                '"': "&quot;",
                "'": "&#39;",
            })[c],
    );
}

// ============ Boot ============
currentLang = detectLang();
applyTheme(localStorage.getItem("nagato_theme") || "dark");
applyI18n();
renderTokenHelp();
renderSearchExtMenu();
buildRankingDateOptions();
bindConfigAutoSave();
connect();
