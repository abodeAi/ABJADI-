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
          formError = "لم نعثر على هذه الغرفة.";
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
        render();
      });
    }
  }

  function renderRoom(room) {
    if (isCheckingRound) {
      appContainer.innerHTML = `
        <section class="card" style="text-align:center;">
          <h2 class="title-md">جاري التحقق من الإجابات...</h2>
          <p class="muted">نراجع الكلمات مع ويكيبيديا العربية ونحسب النقاط.</p>
        </section>
      `;
      return;
    }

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
        const rooms = loadRooms();
        rooms[room.code] = room;
        saveRooms(rooms);
        setCurrentUser({ playerId, name: nick, roomCode: room.code });
        formError = "";
        render();
      });
      return;
    }

    const isHost = Boolean(me.isHost);
    const shareUrl = window.location.href;

    const headerHtml = `
      <section class="card letter-banner">
        <div>
          <p class="muted">غرفة <strong>${room.code}</strong></p>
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
          <p class="muted">راجع الإجابات أو اعتمد أو افتح اعتراضاً عند الحاجة.</p>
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
                      ${ans.status !== "VALID" ? `<button type="button" class="btn btn-red btn-sm approve-btn" data-pid="${p.id}" data-cat="${cat.key}">اعتماد</button>` : ""}
                      <button type="button" class="btn btn-gray btn-sm lookup-btn" data-q="${cat.label} ${ans.raw}">تحقق</button>
                      ${p.id !== me.id ? `<button type="button" class="btn btn-gray btn-sm dispute-open-btn" data-pid="${p.id}" data-cat="${cat.key}" data-word="${ans.raw.replace(/"/g, "&quot;")}">اعتراض</button>` : ""}
                    ` : ""}
                  </div>
                </div>
              `;
            }).join("")}
          </section>
        `).join("")}

        ${lookupQuery ? `
          <section class="card">
            <p class="muted">نص البحث المقترح (لن يُرسل تلقائياً):</p>
            <strong>${lookupQuery}</strong>
            <div style="display:flex; gap:8px; margin-top:10px; flex-wrap:wrap;">
              <a class="btn btn-red btn-sm" style="text-decoration:none" target="_blank" rel="noopener noreferrer" href="https://www.google.com/search?q=${encodeURIComponent(lookupQuery)}">بحث Google</a>
              <a class="btn btn-gray btn-sm" style="text-decoration:none" target="_blank" rel="noopener noreferrer" href="https://ar.wikipedia.org/w/index.php?search=${encodeURIComponent(lookupQuery)}">بحث Wikipedia</a>
              <button id="closeLookupBtn" type="button" class="btn btn-gray btn-sm">إغلاق</button>
            </div>
          </section>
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
