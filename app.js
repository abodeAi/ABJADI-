(function () {
  const STORAGE_ROOMS_KEY = "pocketpage_abjadi_rooms_v1";
  const STORAGE_THEME_KEY = "pocketpage_abjadi_theme_v1";
  const STORAGE_USER_KEY = "pocketpage_abjadi_user_v1";

  // مزامنة الغرفة بين الأجهزة عبر وسيط MQTT عام (بلا حساب ولا خادم خاص).
  // الرسائل لا تُحفظ على الوسيط، لذا نعيد بثّ الحالة كل بضع ثوانٍ.
  const MQTT_URL = "wss://broker.emqx.io:8084/mqtt";
  const SYNC_PREFIX = "abjadi/v1/room/";
  const DEVICE_ID = "d_" + Math.random().toString(36).slice(2, 10);

  const CATEGORIES = [
    { key: "ANIMAL", label: "🐾 حيوان" },
    { key: "PERSON", label: "👤 إنسان" },
    { key: "INANIMATE", label: "🪑 جماد" },
    { key: "PLANT", label: "🌱 نبات" },
    { key: "COUNTRY", label: "🌍 دولة" },
    { key: "SURAH", label: "📖 سورة من القرآن" }
  ];

  const ARABIC_LETTERS = [
    "ا", "ب", "ت", "ث", "ج", "ح", "خ", "د", "ذ", "ر", "ز",
    "س", "ش", "ص", "ض", "ط", "ظ", "ع", "غ", "ف", "ق", "ك",
    "ل", "م", "ن", "ه", "و", "ي"
  ];

  // قائمة سور القرآن الكريم الـ 114
  const QURAN_SURAHS = [
    "الفاتحة", "البقرة", "آل عمران", "النساء", "المائدة", "الأنعام", "الأعراف", "الأنفال", "التوبة", "يونس",
    "هود", "يوسف", "الرعد", "إبراهيم", "الحجر", "النحل", "الإسراء", "الكهف", "مريم", "طه",
    "الأنبياء", "الحج", "المؤمنون", "النور", "الفرقان", "الشعراء", "النمل", "القصص", "العنكبوت", "الروم",
    "لقمان", "السجدة", "الأحزاب", "سبأ", "فاطر", "يس", "الصافات", "ص", "الزمر", "غافر",
    "فصلت", "الشورى", "الزخرف", "الدخان", "الجاثية", "الأحقاف", "محمد", "الفتح", "الحجرات", "ق",
    "الذاريات", "الطور", "النجم", "القمر", "الرحمن", "الواقعة", "الحديد", "المجادلة", "الحشر", "الممتحنة",
    "الصف", "الجمعة", "المنافقون", "التغابن", "الطلاق", "التحريم", "الملك", "القلم", "الحاقة", "المعارج",
    "نوح", "الجن", "المزمل", "المدثر", "القيامة", "الإنسان", "المرسلات", "النبأ", "النازعات", "عبس",
    "التكوير", "الإنفطار", "المطففين", "الإنشقاق", "البروج", "الطارق", "الأعلى", "الغاشية", "الفجر", "البلد",
    "الشمس", "الليل", "الضحى", "الشرح", "التين", "العلق", "القدر", "البينة", "الزلزلة", "العاديات",
    "القارعة", "التكاثر", "العصر", "الهمزة", "الفيل", "قريش", "الماعون", "الكوثر", "الكافرون", "النصر",
    "المسد", "الإخلاص", "الفلق", "الناس"
  ];

  // تُحمَّل القائمة المرجعية للكلمات من words.json عند بدء التطبيق.
  let WORD_LISTS = {};

  const appContainer = document.getElementById("appContainer");
  const themeToggleBtn = document.getElementById("themeToggleBtn");
  const channel = new BroadcastChannel("pocketpage_abjadi_channel");

  let homeMode = "NONE";
  let formError = "";
  let tickInterval = null;
  let lookup = null;
  let disputeModal = null;

  function initTheme() {
    const saved = localStorage.getItem(STORAGE_THEME_KEY);
    if (saved === "dark") {
      document.documentElement.classList.add("dark");
      themeToggleBtn.textContent = "الوضع النهاري";
    }
    themeToggleBtn.addEventListener("click", () => {
      const isDark = document.documentElement.classList.toggle("dark");
      localStorage.setItem(STORAGE_THEME_KEY, isDark ? "dark" : "light");
      themeToggleBtn.textContent = isDark ? "الوضع النهاري" : "الوضع الليلي";
    });
  }

  function loadRooms() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_ROOMS_KEY) || "{}");
    } catch {
      return {};
    }
  }

  function saveRooms(rooms) {
    const code = getRoomCodeFromUrl() || activeCode;
    if (code && rooms[code]) {
      rooms[code].updatedAt = Date.now();
      rooms[code].updatedBy = DEVICE_ID;
    }
    localStorage.setItem(STORAGE_ROOMS_KEY, JSON.stringify(rooms));
    channel.postMessage({ type: "ROOMS_UPDATED" });
    if (code && rooms[code]) schedulePublish(code);
  }

  function getCurrentUser() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_USER_KEY) || "{}");
    } catch {
      return {};
    }
  }

  function setCurrentUser(user) {
    localStorage.setItem(STORAGE_USER_KEY, JSON.stringify(user));
  }

  async function loadWordLists() {
    try {
      const res = await fetch("words.json", { cache: "no-cache" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      WORD_LISTS = await res.json();
    } catch (err) {
      console.warn("تعذر تحميل words.json؛ سيستمر اللعب دون قاموس مرجعي.", err);
      WORD_LISTS = {};
    }
  }

  // ---------- مزامنة الغرف بين الأجهزة ----------

  let mqttClient = null;
  let mqttReady = false;
  let mqttTopic = "";
  let activeCode = "";
  let netState = "off";
  let netLoading = false;
  let libPromise = null;
  let publishedJson = "";
  let publishTimer = null;
  let heartbeatTimer = null;
  let pendingJoin = null;
  let joinWaitTimer = null;
  let joinFailed = false;

  function netPossible() {
    return Boolean(window.mqtt) || netLoading;
  }

  function ensureLib() {
    if (window.mqtt) {
      ensureClient();
      bindActive();
      return;
    }
    if (libPromise) return;
    netLoading = true;
    libPromise = new Promise((resolve) => {
      const urls = [
        "https://cdn.jsdelivr.net/npm/mqtt@5.10.1/dist/mqtt.min.js",
        "https://unpkg.com/mqtt@5.10.1/dist/mqtt.min.js"
      ];
      let index = 0;
      const tryNext = () => {
        if (index >= urls.length) {
          netLoading = false;
          resolve(false);
          render();
          return;
        }
        const script = document.createElement("script");
        script.src = urls[index++];
        script.onload = () => {
          netLoading = false;
          resolve(true);
          ensureClient();
          bindActive();
          render();
        };
        script.onerror = tryNext;
        document.head.appendChild(script);
      };
      tryNext();
    });
  }

  function ensureClient() {
    if (mqttClient || !window.mqtt) return;
    netState = "connecting";
    mqttClient = window.mqtt.connect(MQTT_URL, {
      clientId: "abjadi_" + Math.random().toString(16).slice(2, 12),
      clean: true,
      connectTimeout: 9000,
      reconnectPeriod: 4000,
      keepalive: 30
    });
    mqttClient.on("connect", () => {
      mqttReady = true;
      netState = "online";
      bindActive();
      render();
    });
    mqttClient.on("reconnect", () => {
      netState = "connecting";
    });
    mqttClient.on("close", () => {
      mqttReady = false;
      netState = "connecting";
    });
    mqttClient.on("error", () => {});
    mqttClient.on("message", (topic, payload) => onNetMessage(topic, payload));
  }

  function bindActive() {
    if (!activeCode || !mqttReady || !mqttClient) return;
    const topic = SYNC_PREFIX + activeCode;
    if (mqttTopic !== topic) {
      if (mqttTopic) mqttClient.unsubscribe(mqttTopic);
      mqttTopic = topic;
      mqttClient.subscribe(topic, { qos: 1 });
    }
    requestState();
    publishRoom(activeCode, true);
  }

  function syncRoom(code) {
    if (!code) return;
    activeCode = code;
    startHeartbeat();
    if (window.mqtt) {
      ensureClient();
      bindActive();
    } else {
      ensureLib();
    }
  }

  function stopSync() {
    activeCode = "";
    publishedJson = "";
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = null;
    if (publishTimer) clearTimeout(publishTimer);
    publishTimer = null;
    if (mqttReady && mqttClient && mqttTopic) mqttClient.unsubscribe(mqttTopic);
    mqttTopic = "";
  }

  function startHeartbeat() {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = setInterval(() => {
      if (activeCode && mqttReady) publishRoom(activeCode, true);
    }, 5000);
  }

  function requestState() {
    if (!mqttReady || !mqttClient || !activeCode) return;
    mqttClient.publish(
      SYNC_PREFIX + activeCode,
      JSON.stringify({ type: "SYNC_REQ", from: DEVICE_ID }),
      { qos: 1 }
    );
  }

  function schedulePublish(code) {
    if (!code || !mqttReady) return;
    if (publishTimer) clearTimeout(publishTimer);
    publishTimer = setTimeout(() => {
      if (activeCode === code) publishRoom(code, false);
    }, 250);
  }

  function publishRoom(code, force) {
    if (!mqttReady || !mqttClient || !code) return;
    const room = loadRooms()[code];
    if (!room) return;
    const json = JSON.stringify(room);
    if (!force && json === publishedJson) return;
    publishedJson = json;
    mqttClient.publish(
      SYNC_PREFIX + code,
      JSON.stringify({ type: "STATE", from: DEVICE_ID, room }),
      { qos: 1 }
    );
  }

  const STATUS_RANK = { EMPTY: 0, UNVERIFIED: 1, NEEDS_REVIEW: 1, VALID: 2, REJECTED: 3 };

  function pickAnswer(a, b) {
    if (!a) return b;
    if (!b) return a;
    const ra = STATUS_RANK[a.status] || 0;
    const rb = STATUS_RANK[b.status] || 0;
    if (ra !== rb) return ra > rb ? a : b;
    const ta = a.at || 0;
    const tb = b.at || 0;
    if (ta !== tb) return ta > tb ? a : b;
    const pa = a.points || 0;
    const pb = b.points || 0;
    if (pa !== pb) return pa > pb ? a : b;
    if (Boolean(a.isDuplicate) !== Boolean(b.isDuplicate)) return a.isDuplicate ? a : b;
    return (a.raw || "") >= (b.raw || "") ? a : b;
  }

  function mergePlayers(newer, older) {
    const byId = new Map();
    (older.players || []).forEach((p) => byId.set(p.id, p));
    (newer.players || []).forEach((p) => byId.set(p.id, { ...(byId.get(p.id) || {}), ...p }));
    const order = [];
    (newer.players || []).forEach((p) => {
      if (!order.includes(p.id)) order.push(p.id);
    });
    (older.players || []).forEach((p) => {
      if (!order.includes(p.id)) order.push(p.id);
    });
    return order.map((id) => byId.get(id));
  }

  function mergeRounds(newer, older) {
    const nr = newer.round;
    const or = older.round;
    if (!nr) return nr || null;
    if (!or || nr.number !== or.number) return nr;

    const out = { ...nr };
    const ids = [];
    Object.keys(nr.answers || {}).forEach((id) => ids.push(id));
    Object.keys(or.answers || {}).forEach((id) => {
      if (!ids.includes(id)) ids.push(id);
    });
    out.answers = {};
    ids.forEach((pid) => {
      out.answers[pid] = {};
      CATEGORIES.forEach((cat) => {
        out.answers[pid][cat.key] = pickAnswer(or.answers?.[pid]?.[cat.key], nr.answers?.[pid]?.[cat.key]);
      });
    });

    const disputes = new Map();
    (or.disputes || []).forEach((d) => disputes.set(d.id, d));
    (nr.disputes || []).forEach((d) => disputes.set(d.id, d));
    out.disputes = [...disputes.values()];
    return out;
  }

  // دمج حتمي (Deterministic) حتى تصل كل الأجهزة إلى نفس الحالة بلا حلقات نشر.
  function mergeRoom(local, remote) {
    if (!local) return remote;
    if (!remote) return local;

    const lt = local.updatedAt || 0;
    const rt = remote.updatedAt || 0;
    let newer;
    let older;
    if (lt !== rt) {
      newer = lt > rt ? local : remote;
      older = newer === local ? remote : local;
    } else {
      const lk = (local.updatedBy || "") + "|" + JSON.stringify(local);
      const rk = (remote.updatedBy || "") + "|" + JSON.stringify(remote);
      newer = lk >= rk ? local : remote;
      older = newer === local ? remote : local;
    }

    const out = { ...newer };
    out.players = mergePlayers(newer, older);
    out.round = mergeRounds(newer, older);
    out.updatedAt = Math.max(lt, rt);
    out.updatedBy = newer.updatedBy || "";
    return out;
  }

  function onNetMessage(topic, payload) {
    if (!topic.startsWith(SYNC_PREFIX)) return;
    const code = topic.slice(SYNC_PREFIX.length);
    let msg;
    try {
      msg = JSON.parse(payload.toString());
    } catch {
      return;
    }
    if (!msg || !msg.type || msg.from === DEVICE_ID) return;

    if (msg.type === "SYNC_REQ") {
      if (loadRooms()[code]) publishRoom(code, true);
      return;
    }
    if (msg.type !== "STATE" || !msg.room || msg.room.code !== code) return;
    applyRemoteRoom(code, msg.room);
  }

  function evaluateRound(room) {
    const round = room.round;
    if (!round) return;
    room.players.forEach((p) => {
      CATEGORIES.forEach((cat) => {
        if (round.disabledCategories.includes(cat.key)) return;
        const ans = round.answers?.[p.id]?.[cat.key];
        if (!ans || ans.status === "REJECTED") return;
        ans.status = evaluateAnswer(ans.raw, cat.key, round.letter, room.settings.letterPosition);
      });
    });
    recalculateScores(room);
  }

  function applyRemoteRoom(code, remote) {
    if (activeCode && code !== activeCode) return;
    const rooms = loadRooms();
    const local = rooms[code];
    const merged = mergeRoom(local, remote);
    if (merged.round && (merged.phase === "REVIEW" || merged.phase === "FINISHED")) {
      evaluateRound(merged);
    }

    const before = local ? JSON.stringify(local) : "";
    const after = JSON.stringify(merged);
    if (after && after !== before) {
      rooms[code] = merged;
      localStorage.setItem(STORAGE_ROOMS_KEY, JSON.stringify(rooms));
      channel.postMessage({ type: "ROOMS_UPDATED" });
    }

    if (after) {
      joinFailed = false;
      if (joinWaitTimer) clearTimeout(joinWaitTimer);
    }

    // إن كانت نسختنا تحتوي شيئاً لا يملكه المرسل (إجابة جديدة مثلاً)، نردّ بالكامل.
    if (local && JSON.stringify(mergeRoom(remote, local)) !== JSON.stringify(remote)) {
      publishRoom(code, true);
    }

    if (pendingJoin && pendingJoin.code === code) {
      tryPendingJoin(code);
      return;
    }
    if (after && after !== before) renderPreservingFocus();
  }

  function renderPreservingFocus() {
    const el = document.activeElement;
    const id = el && el.id ? el.id : "";
    const start = el && typeof el.selectionStart === "number" ? el.selectionStart : null;
    render();
    if (!id) return;
    const next = document.getElementById(id);
    if (!next) return;
    next.focus();
    if (start !== null && typeof next.setSelectionRange === "function") {
      try {
        next.setSelectionRange(start, start);
      } catch {
        /* بعض أنواع الحقول لا تدعم ذلك */
      }
    }
  }

  function armJoinTimeout(code) {
    joinFailed = false;
    if (joinWaitTimer) clearTimeout(joinWaitTimer);
    joinWaitTimer = setTimeout(() => {
      if (!loadRooms()[code]) {
        joinFailed = true;
        render();
      }
    }, 8000);
  }

  function retryNetwork(code) {
    if (!code) return;
    joinFailed = false;
    armJoinTimeout(code);
    if (window.mqtt) {
      syncRoom(code);
      render();
      return;
    }
    libPromise = null;
    syncRoom(code);
    render();
  }

  function tryPendingJoin(code) {
    if (!pendingJoin || pendingJoin.code !== code) return;
    const rooms = loadRooms();
    const room = rooms[code];
    if (!room) return;

    const nick = pendingJoin.nick;
    const playerId = "p_" + Math.random().toString(36).slice(2, 9);
    room.players.push({
      id: playerId,
      name: nick,
      isHost: false,
      score: 0,
      lastRoundPoints: 0,
      submitted: false
    });
    if (room.round && !room.round.answers[playerId]) {
      room.round.answers[playerId] = {};
      CATEGORIES.forEach((cat) => {
        room.round.answers[playerId][cat.key] = {
          raw: "",
          status: "EMPTY",
          points: 0,
          isDuplicate: false
        };
      });
    }

    pendingJoin = null;
    setCurrentUser({ playerId, name: nick, roomCode: code });
    saveRooms(rooms);
    render();
  }

  function makeCode() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let code = "";
    for (let i = 0; i < 6; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    return code;
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function normalizeWord(str) {
    let clean = String(str || "")
      .trim()
      .replace(/[\u064B-\u065F\u0670]/g, "")
      .replace(/\u0640/g, "")
      .replace(/[إأآا]/g, "ا")
      .replace(/ة/g, "ه")
      .replace(/ى/g, "ي")
      .replace(/\s+/g, " ");
    if (clean.startsWith("ال") && clean.length > 3) {
      clean = clean.slice(2).trim();
    }
    return clean;
  }

  function matchesLetter(word, letter, pos) {
    const w = normalizeWord(word);
    const l = normalizeWord(letter);
    if (!w || !l) return false;
    return pos === "START" ? w.startsWith(l) : w.endsWith(l);
  }

  // لا يمكن معرفة كل الكلمات الصحيحة لفئة مفتوحة، لذلك لا نعطّل الفئات
  // المفتوحة. قائمة السور فقط مجموعة مكتملة يمكن الاعتماد عليها.
  function getDisabledCategories(letter, pos) {
    const surahMatches = QURAN_SURAHS.some((item) => matchesLetter(item, letter, pos));
    return surahMatches ? [] : ["SURAH"];
  }

  function pickRoundLetter(pos, usedLetters) {
    const pool = ARABIC_LETTERS.filter((l) => !usedLetters.includes(l));
    const list = pool.length ? pool : ARABIC_LETTERS;
    for (let i = 0; i < list.length; i++) {
      const letter = list[Math.floor(Math.random() * list.length)];
      const disabled = getDisabledCategories(letter, pos);
      if (disabled.length < CATEGORIES.length) {
        return { letter, disabled };
      }
    }
    return { letter: "ا", disabled: getDisabledCategories("ا", pos) };
  }

  // حالات الإجابة التي تُحتسب لها نقاط. "UNVERIFIED" تعني أن الكلمة
  // مطابقة للحرف لكنها غير موجودة في قائمتنا المرجعية القصيرة، لذلك
  // نمنحها النقاط مبدئياً ويمكن رفضها عبر الاعتراض.
  function isScoringStatus(status) {
    return status === "VALID" || status === "UNVERIFIED" || status === "NEEDS_REVIEW";
  }

  function evaluateAnswer(word, catKey, letter, pos) {
    const trimmed = String(word || "").trim();
    if (!trimmed) return "EMPTY";
    if (!matchesLetter(trimmed, letter, pos)) return "INVALID";

    const norm = normalizeWord(trimmed);
    const list = catKey === "SURAH" ? QURAN_SURAHS : (WORD_LISTS[catKey] || []);
    const found = list.some((item) => normalizeWord(item) === norm);
    return found ? "VALID" : "UNVERIFIED";
  }

  function recalculateScores(room) {
    const round = room.round;
    if (!round) return;

    room.players.forEach((p) => {
      p.score = Math.max(0, p.score - (p.lastRoundPoints || 0));
      p.lastRoundPoints = 0;
    });

    CATEGORIES.forEach((cat) => {
      if (round.disabledCategories.includes(cat.key)) return;

      const validItems = [];
      room.players.forEach((p) => {
        const ans = round.answers[p.id]?.[cat.key];
        if (!ans) return;
        ans.points = 0;
        ans.isDuplicate = false;
        const fitsLetter = matchesLetter(ans.raw, round.letter, room.settings.letterPosition);
        if (fitsLetter && isScoringStatus(ans.status)) {
          validItems.push({ player: p, ans, key: normalizeWord(ans.raw) });
        }
      });

      const counts = {};
      validItems.forEach((item) => {
        counts[item.key] = (counts[item.key] || 0) + 1;
      });

      validItems.forEach((item) => {
        if (counts[item.key] > 1) {
          item.ans.isDuplicate = true;
          item.ans.points = 5;
          item.player.lastRoundPoints += 5;
        } else {
          item.ans.isDuplicate = false;
          item.ans.points = 10;
          item.player.lastRoundPoints += 10;
        }
      });
    });

    room.players.forEach((p) => {
      p.score += p.lastRoundPoints;
    });
  }

  function finishRound(room) {
    const round = room.round;
    if (!round || round.finished) return;
    round.finished = true;
    room.phase = "REVIEW";

    room.players.forEach((p) => {
      CATEGORIES.forEach((cat) => {
        if (round.disabledCategories.includes(cat.key)) return;
        const ans = round.answers[p.id][cat.key];
        if (ans.status !== "REJECTED") {
          ans.status = evaluateAnswer(ans.raw, cat.key, round.letter, room.settings.letterPosition);
        }
      });
    });

    recalculateScores(room);
    const rooms = loadRooms();
    rooms[room.code] = room;
    saveRooms(rooms);
    render();
  }

  function startNewRound(room, roundNum) {
    const picked = pickRoundLetter(room.settings.letterPosition, room.usedLetters || []);
    room.usedLetters = [...(room.usedLetters || []), picked.letter];
    room.currentRound = roundNum;
    room.phase = "PLAYING";

    const now = Date.now();
    const answers = {};
    room.players.forEach((p) => {
      p.submitted = false;
      p.lastRoundPoints = 0;
      answers[p.id] = {};
      CATEGORIES.forEach((cat) => {
        answers[p.id][cat.key] = {
          raw: "",
          status: "EMPTY",
          points: 0,
          isDuplicate: false
        };
      });
    });

    room.round = {
      number: roundNum,
      letter: picked.letter,
      disabledCategories: picked.disabled,
      startedAt: now,
      endsAt: now + room.settings.durationSec * 1000,
      graceEndsAt: null,
      graceStarted: false,
      finished: false,
      answers,
      disputes: []
    };

    const rooms = loadRooms();
    rooms[room.code] = room;
    saveRooms(rooms);
    render();
  }

  function getRoomCodeFromUrl() {
    const params = new URLSearchParams(window.location.search);
    return (params.get("room") || "").trim().toUpperCase();
  }

  function setRoomInUrl(code) {
    const url = new URL(window.location.href);
    if (code) {
      url.searchParams.set("room", code);
    } else {
      url.searchParams.delete("room");
    }
    window.history.replaceState({}, "", url.toString());
  }

  function renderHome() {
    appContainer.innerHTML = `
      <section class="card">
        <div class="hero-badge">أ</div>
        <h2 class="title-lg">حرف واحد، ألف إجابة!</h2>
        <p class="muted">لعبة هادئة وودودة لجميع الأعمار. أنشئ غرفة أو انضم فوراً.</p>

        <div class="grid-2 field">
          <button id="showCreateBtn" type="button" class="btn btn-red">إنشاء غرفة</button>
          <button id="showJoinBtn" type="button" class="btn btn-gray">الانضمام إلى غرفة</button>
        </div>

        ${homeMode === "CREATE" ? `
          <form id="createForm" class="field">
            <label for="createNick">اسمك المستعار</label>
            <input id="createNick" class="input" maxlength="24" placeholder="اكتب اسمك" />
            ${formError ? `<p class="error-text">${formError}</p>` : ""}
            <div class="field">
              <button type="submit" class="btn btn-red btn-full">ابدأ الغرفة</button>
            </div>
          </form>
        ` : ""}

        ${homeMode === "JOIN" ? `
          <form id="joinForm" class="field">
            <label for="joinNick">اسمك المستعار</label>
            <input id="joinNick" class="input" maxlength="24" placeholder="اكتب اسمك" />
            <div class="field">
              <label for="joinCode">رمز الغرفة</label>
              <input id="joinCode" class="input" maxlength="8" placeholder="مثال: A1B2C3" style="text-transform:uppercase" />
            </div>
            ${formError ? `<p class="error-text">${formError}</p>` : ""}
            <div class="field">
              <button type="submit" class="btn btn-red btn-full">دخول الغرفة</button>
            </div>
          </form>
        ` : ""}
      </section>

      <section class="grid-3">
        <div class="card">
          <strong>1. حرف واحد</strong>
          <p class="muted">يظهر الحرف للجميع في وقت واحد.</p>
        </div>
        <div class="card">
          <strong>2. ست فئات</strong>
          <p class="muted">أجب بهدوء قبل انتهاء الوقت.</p>
        </div>
        <div class="card">
          <strong>3. نقاط عادلة</strong>
          <p class="muted">10 للمنفردة، و5 للمكررة.</p>
        </div>
      </section>
    `;

    document.getElementById("showCreateBtn").addEventListener("click", () => {
      homeMode = "CREATE";
      formError = "";
      render();
    });

    document.getElementById("showJoinBtn").addEventListener("click", () => {
      homeMode = "JOIN";
      formError = "";
      render();
    });

    const createForm = document.getElementById("createForm");
    if (createForm) {
      createForm.addEventListener("submit", (e) => {
        e.preventDefault();
        const nick = document.getElementById("createNick").value.trim();
        if (!nick) {
          formError = "اكتب اسمك أولاً.";
          render();
          return;
        }
        const playerId = "p_" + Math.random().toString(36).slice(2, 9);
        const code = makeCode();
        const rooms = loadRooms();
        rooms[code] = {
          code,
          phase: "LOBBY",
          currentRound: 0,
          usedLetters: [],
          settings: {
            totalRounds: 5,
            durationSec: 90,
            letterPosition: "START",
            earlyGrace3s: false
          },
          players: [
            { id: playerId, name: nick, isHost: true, score: 0, lastRoundPoints: 0, submitted: false }
          ],
          round: null
        };
        saveRooms(rooms);
        setCurrentUser({ playerId, name: nick, roomCode: code });
        setRoomInUrl(code);
        syncRoom(code);
        render();
      });
    }

    const joinForm = document.getElementById("joinForm");
    if (joinForm) {
      joinForm.addEventListener("submit", (e) => {
        e.preventDefault();
        const nick = document.getElementById("joinNick").value.trim();
        const code = document.getElementById("joinCode").value.trim().toUpperCase();
        if (!nick) {
          formError = "اكتب اسمك أولاً.";
          render();
          return;
        }
        const rooms = loadRooms();
        const room = rooms[code];
        if (!room) {
          // قد تكون الغرفة على جهاز آخر؛ ننتظر وصول حالتها من الشبكة.
          pendingJoin = { code, nick };
          formError = "";
          setRoomInUrl(code);
          syncRoom(code);
          armJoinTimeout(code);
          render();
          return;
        }
        const playerId = "p_" + Math.random().toString(36).slice(2, 9);
        room.players.push({
          id: playerId,
          name: nick,
          isHost: false,
          score: 0,
          lastRoundPoints: 0,
          submitted: false
        });
        if (room.round && !room.round.answers[playerId]) {
          room.round.answers[playerId] = {};
          CATEGORIES.forEach((cat) => {
            room.round.answers[playerId][cat.key] = {
              raw: "",
              status: "EMPTY",
              points: 0,
              isDuplicate: false
            };
          });
        }
        saveRooms(rooms);
        setCurrentUser({ playerId, name: nick, roomCode: code });
        setRoomInUrl(code);
        syncRoom(code);
        render();
      });
    }
  }

  function renderRoom(room) {
    const user = getCurrentUser();
    let me = room.players.find((p) => p.id === user.playerId);

    if (!me) {
      appContainer.innerHTML = `
        <section class="card">
          <h2 class="title-md">انضمام إلى غرفة ${room.code}</h2>
          <p class="muted">اكتب اسمك للدخول فوراً.</p>
          <form id="quickJoinForm" class="field">
            <label for="quickNick">اسمك المستعار</label>
            <input id="quickNick" class="input" maxlength="24" placeholder="اكتب اسمك" />
            ${formError ? `<p class="error-text">${formError}</p>` : ""}
            <div class="field">
              <button type="submit" class="btn btn-red btn-full">دخول</button>
            </div>
          </form>
        </section>
      `;
      document.getElementById("quickJoinForm").addEventListener("submit", (e) => {
        e.preventDefault();
        const nick = document.getElementById("quickNick").value.trim();
        if (!nick) {
          formError = "اكتب اسمك أولاً.";
          render();
          return;
        }
        const playerId = "p_" + Math.random().toString(36).slice(2, 9);
        const rooms = loadRooms();
        const latest = rooms[room.code] || room;
        latest.players.push({
          id: playerId,
          name: nick,
          isHost: false,
          score: 0,
          lastRoundPoints: 0,
          submitted: false
        });
        if (latest.round && !latest.round.answers[playerId]) {
          latest.round.answers[playerId] = {};
          CATEGORIES.forEach((cat) => {
            latest.round.answers[playerId][cat.key] = {
              raw: "",
              status: "EMPTY",
              points: 0,
              isDuplicate: false
            };
          });
        }
        rooms[room.code] = latest;
        saveRooms(rooms);
        setCurrentUser({ playerId, name: nick, roomCode: room.code });
        formError = "";
        syncRoom(room.code);
        render();
      });
      return;
    }

    const isHost = Boolean(me.isHost);
    const shareUrl = window.location.href;
    const netBadge = !netPossible()
      ? `<span class="pill-gray" title="تعذر الاتصال بالشبكة؛ اللعب داخل هذا المتصفح فقط">📴 محلي</span>`
      : netState === "online"
        ? `<span class="pill-gray" title="متصل بالغرفة عبر الإنترنت">🌐 متصل</span>`
        : `<span class="pill-gray" title="جارٍ الاتصال بالغرفة...">⏳ اتصال</span>`;

    const headerHtml = `
      <section class="card letter-banner">
        <div>
          <p class="muted">غرفة <strong>${room.code}</strong> ${netBadge}</p>
          <p class="muted">أهلاً <strong>${me.name}</strong> ${isHost ? "• مضيف الغرفة" : ""}</p>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button id="copyLinkBtn" type="button" class="btn btn-gray btn-sm">نسخ الرابط</button>
          <button id="homeBackBtn" type="button" class="btn btn-gray btn-sm">الرئيسية</button>
        </div>
      </section>
    `;

    let bodyHtml = "";

    if (room.phase === "LOBBY") {
      bodyHtml = `
        <section class="card">
          <h2 class="title-md">اللاعبون في الغرفة</h2>
          ${room.players.map((p) => `
            <div class="list-row">
              <span>${p.name}</span>
              <span class="${p.isHost ? "pill" : "pill-gray"}">${p.isHost ? "مضيف" : "لاعب"}</span>
            </div>
          `).join("")}
        </section>

        <section class="card">
          <h2 class="title-md">إعدادات الجولة</h2>
          <div class="grid-2">
            <div class="field">
              <label for="roundsSelect">عدد الجولات</label>
              <select id="roundsSelect" class="select" ${!isHost ? "disabled" : ""}>
                ${[3, 5, 10].map((n) => `<option value="${n}" ${room.settings.totalRounds === n ? "selected" : ""}>${n} جولات</option>`).join("")}
              </select>
            </div>
            <div class="field">
              <label for="durationSelect">مدة الجولة</label>
              <select id="durationSelect" class="select" ${!isHost ? "disabled" : ""}>
                ${[60, 90, 120, 150, 180].map((s) => `<option value="${s}" ${room.settings.durationSec === s ? "selected" : ""}>${s} ثانية</option>`).join("")}
              </select>
            </div>
            <div class="field">
              <label for="posSelect">موضع الحرف</label>
              <select id="posSelect" class="select" ${!isHost ? "disabled" : ""}>
                <option value="START" ${room.settings.letterPosition === "START" ? "selected" : ""}>بداية الكلمة</option>
                <option value="END" ${room.settings.letterPosition === "END" ? "selected" : ""}>نهاية الكلمة</option>
              </select>
            </div>
            <div class="field">
              <label for="graceSelect">التسليم السريع</label>
              <select id="graceSelect" class="select" ${!isHost ? "disabled" : ""}>
                <option value="false" ${!room.settings.earlyGrace3s ? "selected" : ""}>حسب الوقت المحدد</option>
                <option value="true" ${room.settings.earlyGrace3s ? "selected" : ""}>مهلة 3 ثوانٍ عند أول تسليم كامل</option>
              </select>
            </div>
          </div>

          <div class="field">
            ${isHost
              ? `<button id="startGameBtn" type="button" class="btn btn-red btn-full">ابدأ اللعب</button>`
              : `<p class="muted">بانتظار المضيف لبدء الجولة.</p>`}
          </div>
        </section>
      `;
    } else if (room.phase === "PLAYING" && room.round) {
      const round = room.round;
      const myAnswers = round.answers[me.id] || {};
      bodyHtml = `
        <section class="card letter-banner">
          <div>
            <p class="muted">الجولة ${round.number} من ${room.settings.totalRounds}</p>
            <h2 class="title-md">${room.settings.letterPosition === "START" ? "كلمات تبدأ بحرف:" : "كلمات تنتهي بحرف:"}</h2>
          </div>
          <div class="letter-box">${round.letter}</div>
          <div>
            <p class="muted">الوقت</p>
            <div id="countdownDisplay" class="timer-num">-- ث</div>
          </div>
        </section>

        <section class="grid-2" style="margin-bottom:16px;">
          ${CATEGORIES.map((cat) => {
            const isDisabled = round.disabledCategories.includes(cat.key);
            const val = myAnswers[cat.key]?.raw || "";
            return `
              <div class="cat-card ${isDisabled ? "disabled" : ""}">
                <label for="cat_${cat.key}"><strong>${cat.label}</strong></label>
                ${isDisabled
                  ? `<p class="muted field">لا توجد إجابة متاحة لهذا الحرف</p>`
                  : `<input id="cat_${cat.key}" data-cat="${cat.key}" class="input field ans-input" maxlength="50" value="${val.replace(/"/g, "&quot;")}" placeholder="اكتب إجابتك" ${me.submitted ? "disabled" : ""} />`
                }
              </div>
            `;
          }).join("")}
        </section>

        <button id="submitAnswersBtn" type="button" class="btn btn-red btn-full" ${me.submitted ? "disabled" : ""}>
          ${me.submitted ? "تم تسليم إجاباتك" : "تسليم الإجابات"}
        </button>
      `;
    } else if (room.phase === "REVIEW" && room.round) {
      const round = room.round;
      bodyHtml = `
        <section class="card">
          <h2 class="title-md">مراجعة الجولة ${round.number} • الحرف «${round.letter}»</h2>
          <p class="muted">راجع الإجابات أو افتح اعتراضاً عند الحاجة.</p>
        </section>

        ${round.disputes.map((d) => {
          const targetPlayer = room.players.find((p) => p.id === d.targetPlayerId);
          const targetWord = round.answers[d.targetPlayerId]?.[d.category]?.raw || "";
          const canVote = !d.resolved && d.targetPlayerId !== me.id && !d.votes.includes(me.id);
          return `
            <section class="card winner-row">
              <strong>اعتراض على «${targetWord}» (${targetPlayer ? targetPlayer.name : ""})</strong>
              <p class="muted">السبب: ${d.reason}</p>
              <p class="muted field">${d.outcome || "التصويت مفتوح"}</p>
              ${canVote ? `
                <div style="display:flex; gap:8px; margin-top:10px;">
                  <button type="button" class="btn btn-gray btn-sm vote-btn" data-did="${d.id}" data-choice="ACCEPT">قبول</button>
                  <button type="button" class="btn btn-red btn-sm vote-btn" data-did="${d.id}" data-choice="REJECT">رفض</button>
                </div>
              ` : ""}
            </section>
          `;
        }).join("")}

        ${CATEGORIES.filter((c) => !round.disabledCategories.includes(c.key)).map((cat) => `
          <section class="card">
            <h3 class="title-md">${cat.label}</h3>
            ${room.players.map((p) => {
              const ans = round.answers[p.id]?.[cat.key] || { raw: "", points: 0, status: "EMPTY" };
              const hasWord = Boolean(ans.raw && ans.raw.trim());
              return `
                <div class="list-row">
                  <div>
                    <span class="muted">${p.name}:</span>
                    <strong>${hasWord ? ans.raw : "—"}</strong>
                  </div>
                  <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                    <span class="pill">${ans.points} نقطة</span>
                    ${hasWord ? `
                      <button type="button" class="btn btn-gray btn-sm lookup-btn" data-q="${escapeHtml(ans.raw)}" data-known="${ans.status === "VALID" ? "1" : "0"}">تحقق</button>
                      ${p.id !== me.id ? `<button type="button" class="btn btn-gray btn-sm dispute-open-btn" data-pid="${p.id}" data-cat="${cat.key}" data-word="${ans.raw.replace(/"/g, "&quot;")}">اعتراض</button>` : ""}
                    ` : ""}
                  </div>
                </div>
              `;
            }).join("")}
          </section>
        `).join("")}

        ${lookup ? `
          <div class="modal-overlay" id="lookupOverlay">
            <div class="modal" role="dialog" aria-modal="true" aria-label="التحقق من الكلمة">
              <p class="muted" style="text-align:center; margin-bottom:6px">تحقق من الكلمة</p>
              <p class="lookup-word">${escapeHtml(lookup.word)}</p>
              <p class="lookup-verdict ${lookup.known ? "is-known" : "is-unknown"}">
                ${lookup.known ? "✓ موجودة في المرجع" : "غير موجودة في المرجع — يمكنك البحث"}
              </p>
              <div class="grid-2">
                <a class="btn btn-red" style="text-decoration:none; text-align:center" target="_blank" rel="noopener noreferrer" href="https://www.google.com/search?q=${encodeURIComponent(lookup.word)}">بحث Google</a>
                <a class="btn btn-gray" style="text-decoration:none; text-align:center" target="_blank" rel="noopener noreferrer" href="https://ar.wikipedia.org/w/index.php?search=${encodeURIComponent(lookup.word)}">بحث Wikipedia</a>
              </div>
              <button id="closeLookupBtn" type="button" class="btn btn-gray btn-full field">إغلاق</button>
            </div>
          </div>
        ` : ""}

        ${disputeModal ? `
          <section class="card winner-row">
            <strong>اعتراض على: «${disputeModal.word}»</strong>
            <div class="field">
              <input id="disputeReasonInput" class="input" placeholder="اكتب سبب الاعتراض" />
            </div>
            <div style="display:flex; gap:8px; margin-top:10px;">
              <button id="sendDisputeBtn" type="button" class="btn btn-red btn-sm">إرسال الاعتراض</button>
              <button id="cancelDisputeBtn" type="button" class="btn btn-gray btn-sm">إلغاء</button>
            </div>
          </section>
        ` : ""}

        ${isHost ? `
          <button id="nextRoundBtn" type="button" class="btn btn-red btn-full">
            ${room.currentRound < room.settings.totalRounds ? "الجولة التالية" : "عرض النتائج النهائية"}
          </button>
        ` : `<p class="muted" style="text-align:center">بانتظار المضيف للمتابعة.</p>`}
      `;
    } else if (room.phase === "FINISHED") {
      const sorted = [...room.players].sort((a, b) => b.score - a.score);
      const topScore = sorted[0] ? sorted[0].score : 0;
      bodyHtml = `
        <section class="card">
          <h2 class="title-lg" style="color:var(--red)">النتائج النهائية</h2>
          <p class="muted">أحسنت! هذا ترتيب الجميع في الغرفة.</p>
          <div class="field">
            ${sorted.map((p, idx) => {
              const isWinner = p.score === topScore && topScore > 0;
              return `
                <div class="list-row ${isWinner ? "winner-row" : ""}">
                  <div>
                    <span class="pill">#${idx + 1}</span>
                    <strong style="margin-right:6px">${p.name}</strong>
                    ${isWinner ? `<span class="pill">الأول</span>` : ""}
                  </div>
                  <strong>${p.score} نقطة</strong>
                </div>
              `;
            }).join("")}
          </div>
          <div class="grid-2 field">
            ${isHost ? `<button id="playAgainBtn" type="button" class="btn btn-red">العب مرة أخرى</button>` : ""}
            <button id="finishHomeBtn" type="button" class="btn btn-gray">الصفحة الرئيسية</button>
          </div>
        </section>
      `;
    }

    appContainer.innerHTML = headerHtml + bodyHtml;

    document.getElementById("copyLinkBtn")?.addEventListener("click", () => {
      navigator.clipboard?.writeText(shareUrl);
    });

    document.getElementById("homeBackBtn")?.addEventListener("click", () => {
      setRoomInUrl("");
      render();
    });

    ["roundsSelect", "durationSelect", "posSelect", "graceSelect"].forEach((id) => {
      document.getElementById(id)?.addEventListener("change", () => {
        if (!isHost) return;
        const latestRooms = loadRooms();
        const r = latestRooms[room.code];
        if (!r) return;
        r.settings.totalRounds = Number(document.getElementById("roundsSelect").value);
        r.settings.durationSec = Number(document.getElementById("durationSelect").value);
        r.settings.letterPosition = document.getElementById("posSelect").value;
        r.settings.earlyGrace3s = document.getElementById("graceSelect").value === "true";
        saveRooms(latestRooms);
      });
    });

    document.getElementById("startGameBtn")?.addEventListener("click", () => {
      const latestRooms = loadRooms();
      const r = latestRooms[room.code];
      if (!r) return;
      r.usedLetters = [];
      r.players.forEach((p) => {
        p.score = 0;
        p.lastRoundPoints = 0;
        p.submitted = false;
      });
      startNewRound(r, 1);
    });

    document.querySelectorAll(".ans-input").forEach((input) => {
      input.addEventListener("input", (e) => {
        const latestRooms = loadRooms();
        const r = latestRooms[room.code];
        if (!r || !r.round || r.phase !== "PLAYING") return;
        const catKey = e.target.getAttribute("data-cat");
        r.round.answers[me.id][catKey].raw = e.target.value;
        r.round.answers[me.id][catKey].at = Date.now();
        saveRooms(latestRooms);
      });
    });

    document.getElementById("submitAnswersBtn")?.addEventListener("click", () => {
      const latestRooms = loadRooms();
      const r = latestRooms[room.code];
      if (!r || !r.round) return;
      const selfPlayer = r.players.find((p) => p.id === me.id);
      if (!selfPlayer) return;
      selfPlayer.submitted = true;

      const allFilled = CATEGORIES.filter(
        (c) => !r.round.disabledCategories.includes(c.key)
      ).every((c) => Boolean((r.round.answers[me.id][c.key]?.raw || "").trim()));

      if (r.settings.earlyGrace3s && allFilled && !r.round.graceStarted) {
        r.round.graceStarted = true;
        r.round.graceEndsAt = Math.min(r.round.endsAt, Date.now() + 3000);
      }

      saveRooms(latestRooms);
      render();
    });

    if (tickInterval) {
      clearInterval(tickInterval);
      tickInterval = null;
    }
    if (room.phase === "PLAYING" && room.round) {
      tickInterval = setInterval(() => {
        const latestRooms = loadRooms();
        const r = latestRooms[room.code];
        if (!r || !r.round || r.phase !== "PLAYING") return;
        const targetTime = r.round.graceEndsAt || r.round.endsAt;
        const secLeft = Math.max(0, Math.ceil((targetTime - Date.now()) / 1000));
        const el = document.getElementById("countdownDisplay");
        if (el) {
          el.textContent = secLeft + " ث";
          el.classList.toggle("timer-urgent", secLeft <= 10);
        }
        if (secLeft <= 0) {
          clearInterval(tickInterval);
          finishRound(r);
        }
      }, 250);
    }

    document.querySelectorAll(".lookup-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        lookup = {
          word: btn.getAttribute("data-q") || "",
          known: btn.getAttribute("data-known") === "1"
        };
        render();
      });
    });

    document.getElementById("lookupOverlay")?.addEventListener("click", (e) => {
      if (e.target.id === "lookupOverlay") {
        lookup = null;
        render();
      }
    });

    document.getElementById("closeLookupBtn")?.addEventListener("click", () => {
      lookup = null;
      render();
    });

    document.querySelectorAll(".dispute-open-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        disputeModal = {
          targetPlayerId: btn.getAttribute("data-pid"),
          category: btn.getAttribute("data-cat"),
          word: btn.getAttribute("data-word")
        };
        render();
      });
    });

    document.getElementById("cancelDisputeBtn")?.addEventListener("click", () => {
      disputeModal = null;
      render();
    });

    document.getElementById("sendDisputeBtn")?.addEventListener("click", () => {
      const reason = document.getElementById("disputeReasonInput").value.trim();
      if (!reason || !disputeModal) return;
      const latestRooms = loadRooms();
      const r = latestRooms[room.code];
      if (!r || !r.round) return;

      r.round.disputes.push({
        id: "d_" + Math.random().toString(36).slice(2, 8),
        challengerId: me.id,
        targetPlayerId: disputeModal.targetPlayerId,
        category: disputeModal.category,
        reason,
        votes: [],
        resolved: false,
        outcome: "بانتظار أصوات اللاعبين"
      });

      disputeModal = null;
      saveRooms(latestRooms);
      render();
    });

    document.querySelectorAll(".vote-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const did = btn.getAttribute("data-did");
        const choice = btn.getAttribute("data-choice");
        const latestRooms = loadRooms();
        const r = latestRooms[room.code];
        if (!r || !r.round) return;
        const d = r.round.disputes.find((item) => item.id === did);
        if (!d || d.resolved || d.targetPlayerId === me.id || d.votes.includes(me.id)) return;

        d.votes.push(me.id);
        const ans = r.round.answers[d.targetPlayerId]?.[d.category];
        if (choice === "REJECT" && ans) {
          ans.status = "REJECTED";
          d.resolved = true;
          d.outcome = "تم رفض الإجابة (0 نقطة)";
        } else if (choice === "ACCEPT" && ans) {
          ans.status = "VALID";
          d.resolved = true;
          d.outcome = "تم قبول الإجابة";
        }

        recalculateScores(r);
        saveRooms(latestRooms);
        render();
      });
    });

    document.getElementById("nextRoundBtn")?.addEventListener("click", () => {
      const latestRooms = loadRooms();
      const r = latestRooms[room.code];
      if (!r) return;
      if (r.currentRound < r.settings.totalRounds) {
        startNewRound(r, r.currentRound + 1);
      } else {
        r.phase = "FINISHED";
        saveRooms(latestRooms);
        render();
      }
    });

    document.getElementById("playAgainBtn")?.addEventListener("click", () => {
      const latestRooms = loadRooms();
      const r = latestRooms[room.code];
      if (!r) return;
      r.usedLetters = [];
      r.players.forEach((p) => {
        p.score = 0;
        p.lastRoundPoints = 0;
        p.submitted = false;
      });
      startNewRound(r, 1);
    });

    document.getElementById("finishHomeBtn")?.addEventListener("click", () => {
      setRoomInUrl("");
      render();
    });
  }

  function render() {
    const code = getRoomCodeFromUrl();
    if (!code) {
      if (activeCode) stopSync();
      renderHome();
      return;
    }
    const rooms = loadRooms();
    const room = rooms[code];
    if (!room) {
      const waiting = netPossible() && !joinFailed;
      appContainer.innerHTML = waiting ? `
        <section class="card">
          <h2 class="title-md">جارٍ الاتصال بالغرفة ${escapeHtml(code)}…</h2>
          <p class="muted">ننتظر وصول بيانات الغرفة من جهاز المضيف. تأكد أن أحداً في الغرفة ما زال يفتح الصفحة.</p>
          <div class="field">
            <button id="notFoundHomeBtn" type="button" class="btn btn-gray btn-full">العودة للرئيسية</button>
          </div>
        </section>
      ` : `
        <section class="card">
          <h2 class="title-md">الغرفة غير موجودة</h2>
          <p class="muted">تأكد من رمز الغرفة، أو أن المضيف ما زال يفتح الصفحة، ثم أعد المحاولة.</p>
          <div class="grid-2 field">
            <button id="retryJoinBtn" type="button" class="btn btn-red">إعادة المحاولة</button>
            <button id="notFoundHomeBtn" type="button" class="btn btn-gray">العودة للرئيسية</button>
          </div>
        </section>
      `;
      document.getElementById("notFoundHomeBtn")?.addEventListener("click", () => {
        pendingJoin = null;
        setRoomInUrl("");
        render();
      });
      document.getElementById("retryJoinBtn")?.addEventListener("click", () => {
        retryNetwork(code);
      });
      return;
    }
    renderRoom(room);
  }

  channel.addEventListener("message", (event) => {
    if (event.data?.type === "ROOMS_UPDATED") {
      renderPreservingFocus();
    }
  });

  window.addEventListener("storage", (event) => {
    if (event.key === STORAGE_ROOMS_KEY) {
      renderPreservingFocus();
    }
  });

  initTheme();
  const bootCode = getRoomCodeFromUrl();
  if (bootCode) {
    syncRoom(bootCode);
    if (!loadRooms()[bootCode]) armJoinTimeout(bootCode);
  }
  render();
  loadWordLists();
})();
