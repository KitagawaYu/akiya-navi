/* あきやナビ 画面(JavaScript版)。判定は engine.js。通信はしない。 */
(function () {
  "use strict";
  const engine = window.AkiyaEngine, appData = window.AKIYA_DATA;
  // 選んだあとの一言(読み上げにも知らせる)と、結果の題の下の一言。丁寧語で、断定しない
  const messages = Object.freeze({
    selected: label => `選びました。よければ「${label}」を押してください。`,
    unknown: "まだ分からなくても大丈夫です。あとで窓口で確かめましょう。",
    serious: "教えていただき、ありがとうございます。相談メモに載せておきます。",
    result: "おつかれさまです。"
  });
  let resumeState = null;
  // 基本の質問。「vacancy」は画面だけの1問で、答えを status と vacant_years の2つに分けて持つ(制度の条件と紙は、その2つを使う)。
  // 市町村の窓口の8つの回答のうち4つが「空き家になった時期」を最初に知りたいと答えたため、基本の質問に入れた(2026-12-05、北川さん)
  // 工事の契約の質問は、画面から外した(2026-12-05、北川さん)。判定のデータが使うので、定義は残す(HIDDEN_QUESTIONS)
  // 「この家は、相続したものですか」は、追加の質問から、名義の変更(相続登記)の前に移した(2026-12-05、北川さん)
  // 追加の質問は廃止し、構造、建物の種類、空き家バンクも基本の質問にした(2026-12-05、北川さん)
  const coreQuestionIds = ["intent", "vacancy", "inheritance", "registered", "owners", "structure", "type", "bank"];
  const questions = appData.questions, questionsById = Object.fromEntries(questions.map(question => [question.id, question]));
  const vacancyAnswerIds = ["status", "vacant_years"];
  // 期間ではなく時期(年)で聞く(2026-12-05、北川さん)。選択肢は上から「まだ住んでいて、これから空き家になる予定」、年のプルダウンの行、「わからない」。
  // 紙には「2022年ごろから」とだけ載せ、何年たったかは書かない(途中でまた住んだ時期があるかもしれず、正確とは限らないため)。
  // 年の行は、ほかの選択肢(.opt)と別の部品(.opt-y)。プルダウンは今年から1990年までと「1989年以前」。和暦を括弧で添える
  const vacancyQuestion = {
    id: "vacancy", label: "空き家になったのはいつ頃ですか", help: "", short: "空き家になった時期",
    options: [{ value: "soon", label: "まだ住んでいて、これから空き家になる予定" }],
  };
  const firstListedYear = 1990, earlierYearsValue = "1989-";   // 1989年以前は、ひとまとめ
  const wareki = year => year >= 2019 ? (year === 2019 ? "令和元年" : `令和${year - 2018}年`) : `平成${year - 1988}年`;
  const yearOptions = () => {
    const yearOptionList = [];
    for (let year = new Date().getFullYear(); year >= firstListedYear; year--) yearOptionList.push({ value: String(year), label: `${year}年(${wareki(year)})` });
    yearOptionList.push({ value: earlierYearsValue, label: "1989年以前" });   // スマホの幅で切れないよう、和暦は付けない
    return yearOptionList;
  };
  // プルダウンの値か確かめる。正しければ、そのまま返す。そうでなければ null
  const vacancyYear = value => yearOptions().some(option => option.value === value) ? value : null;
  // 年の行の後ろの文: 「1989年以前」なら「から」、それ以外は「ごろから」(「以前 ごろから」と読ませない)
  const yearSuffix = value => value === earlierYearsValue ? "から" : "ごろから";
  // vacancy の答えを、status と vacant_years(と、年を答えたときは vacant_since)に分ける。
  // vacant_years は、画面に出していない制度の判定が使う幅。今年との差で決める(年だけなので、1年に満たないかの境目はおおよそ)
  function setVacancy(value) {
    delete answers.vacant_since;
    const selectedYear = vacancyYear(value);
    if (value === "soon") { answers.status = "soon"; delete answers.vacant_years; }
    else if (value === engine.UNKNOWN) { answers.status = engine.UNKNOWN; answers.vacant_years = engine.UNKNOWN; }
    else if (selectedYear) {
      const yearsSinceVacant = new Date().getFullYear() - parseInt(selectedYear, 10);
      answers.status = "vacant"; answers.vacant_since = selectedYear; answers.vacant_years = yearsSinceVacant < 1 ? "lt1" : yearsSinceVacant <= 3 ? "y1to3" : "gt3";
    }
  }
  const getCoreQuestion = questionId => questionId === "vacancy" ? vacancyQuestion : questionsById[questionId];
  const municipalityQuestion = engine.municipalityQuestion(appData.municipalities);   // 福井県内の17の市町村(2026-12-03)
  const consultQuestion = engine.consultQuestion();
  const troubleQuestion = engine.troubleQuestion();   // いま、困っていることは(複数選択。市町村の次。2026-12-05、北川さん)
  const answers = {};
  const getElementById = id => document.getElementById(id);

  // 画面の部品(HTMLの要素)を作る小さな関数。引数は、タグ名、属性、中身の順。
  // 名前は h のまま、中身もこの形のまま変えない(安全検査が、この定義と同じ1つだけを許すため)
  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === "class") e.className = v; else if (k === "text") e.textContent = v; else e.setAttribute(k, v);
    }
    for (const k of kids.flat(Infinity)) if (k !== null && k !== undefined) e.append(k.nodeType ? k : document.createTextNode(k));
    return e;
  }
  // 外部のリンクは、URLそのものではなく「公式ページを開く」の文にし、行き先のドメインを小さく添える
  function createOfficialLink(url, label) {
    if (!/^https?:\/\//.test(url)) return document.createTextNode(url);
    let host = "";
    try { host = new URL(url).hostname; } catch (error) { host = ""; }
    return h("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, label || "公式ページを開く", host ? h("span", { class: "domain" }, `(${host})`) : null);
  }
  // 折りたたみの見出しに、開閉の印と「開く/閉じる」を添える(読み上げは details の状態で伝わるので、印は読ませない)
  function addSummaryToggle(summary) {
    if (summary.querySelector(".toggle")) return summary;
    summary.append(h("span", { class: "toggle", "aria-hidden": "true" }, h("span", { class: "when-closed" }, "＋ 開く"), h("span", { class: "when-open" }, "− 閉じる")));
    return summary;
  }
  const setArrowLabel = (button, text) => button.replaceChildren(text + " ", h("span", { "aria-hidden": "true" }, "→"));
  function getLocalDate() { const date = new Date(); return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-"); }

  // ---- 質問(1画面に1問) ----
  // 市町村、困っていること(複数選択。2026-12-05、北川さん)、基本の8問、窓口で相談したいこと(複数選択)。全部で11問。複数選択は、選ばなくても進める
  const coreQuestionFlow = [municipalityQuestion, troubleQuestion, ...coreQuestionIds.map(getCoreQuestion), consultQuestion];
  // 画面で聞かない質問(2026-12-05、北川さん)。判定のデータが使うので、質問の定義(data.js)には残す
  const hiddenQuestionIds = ["topic", "built", "distance", "heirs_contact", "contracted"];
  let activeQuestionFlow = coreQuestionFlow, currentQuestionIndex = 0, returnToResult = false;

  // 履歴には、画面の状態(結果か質問か、どの質問か)を持たせる。戻る・進むで、同じ画面を復元する
  // sid: このページを開いた回ごとの印。やり直したあと、再読み込みのあとの、古い履歴は、結果を出さずにトップへ戻す
  let isRestoringHistory = false, sessionId = Math.random().toString(36).slice(2);
  const getFlowKey = () => activeQuestionFlow === coreQuestionFlow ? "core" : "q:" + activeQuestionFlow[0].id;
  // 古い履歴の "more"(追加の質問。2026-12-05 に廃止)は、基本の質問として開く
  const getFlowByKey = historyFlowKey => historyFlowKey === "core" || historyFlowKey === "more" ? coreQuestionFlow : [[municipalityQuestion, troubleQuestion, consultQuestion, vacancyQuestion, ...questions].find(question => "q:" + question.id === historyFlowKey)];
  const getHistoryState = () => !getElementById("start-view").hidden ? { view: "start", sid: sessionId } : !getElementById("guide-view").hidden ? { view: "guide", sid: sessionId } : getElementById("result-view").hidden ? { view: "ask", flow: getFlowKey(), pos: currentQuestionIndex, backToResult: returnToResult, sid: sessionId } : { view: "result", sid: sessionId };
  function pushHistory() { if (!isRestoringHistory) history.pushState(getHistoryState(), ""); }
  function restoreHistory(historyState) {
    if (!historyState || !historyState.view) return;
    isRestoringHistory = true;
    try {
      if (historyState.view === "start" || historyState.sid !== sessionId) showStart();
      else if (historyState.view === "guide") showGuide();
      else if (historyState.view === "result") showResult();
      else {
        activeQuestionFlow = getFlowByKey(historyState.flow); currentQuestionIndex = historyState.pos; returnToResult = !!historyState.backToResult;
        if (!activeQuestionFlow[currentQuestionIndex]) { showStart(); return; }
        if (shouldSkipQuestion(activeQuestionFlow[currentQuestionIndex])) currentQuestionIndex = findNextQuestionIndex(1);   // 答えが変わって、いまは聞かない質問。次へ進む
        if (currentQuestionIndex >= activeQuestionFlow.length) showResult(); else showQuestion();
      }
    } finally { isRestoringHistory = false; }
  }
  // 「もうすぐ誰も住まなくなる」と答えたら、空き家の期間は聞かない(矛盾を作らない)
  const shouldSkipQuestion = question => question && question.id === "vacant_years" && answers.status === "soon";
  function findNextQuestionIndex(direction) { let index = currentQuestionIndex + direction; while (index >= 0 && index < activeQuestionFlow.length && shouldSkipQuestion(activeQuestionFlow[index])) index += direction; return index; }
  function showView(name) { getElementById("start-view").hidden = name !== "start"; getElementById("guide-view").hidden = name !== "guide"; getElementById("ask-view").hidden = name !== "ask"; getElementById("result-view").hidden = name !== "result"; window.scrollTo(0, 0); }

  let fitStartSample = () => {};
  function showStart() {
    showView("start");
    requestAnimationFrame(() => fitStartSample());
    getElementById("resume").hidden = !resumeState;
    getElementById("start").textContent = resumeState ? "最初の質問から確認する" : "相談をはじめる";
    pushHistory();
    if (!isRestoringHistory) getElementById("app-title").focus({ preventScroll: true });
  }

  // 使い方・通信とプライバシー(画面の下のリンクから開く)。「戻る」は、開く前の画面へ戻す
  function showGuide() {
    showView("guide");
    pushHistory();
    if (!isRestoringHistory) getElementById("guide-title").focus({ preventScroll: true });
  }

  function needsCarefulFeedback(question, value) {
    return question.id === 'owners' && value === 'multi_open';
  }
  function selectAnswer(question, value) {
    answers[question.id] = value;
    if (question === vacancyQuestion) setVacancy(value);
    if (question.id === 'status' && value === 'soon') delete answers.vacant_years;
    document.querySelectorAll('#ask .opt').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.value === value)));
    if (question === vacancyQuestion && getElementById('vacancy-pick')) {
      // 年以外(まだ住んでいて、わからない)を選んだら、プルダウンを「年を選ぶ」に戻す(画面と答えを食い違わせない)
      getElementById('vacancy-pick').setAttribute('aria-pressed', String(!!vacancyYear(value)));
      if (!vacancyYear(value)) getElementById('vacancy-year').value = "";
      getElementById('year-suffix').textContent = yearSuffix(value);
    }
    if (question === municipalityQuestion) updateMapSelection(value);
    getElementById('skip').setAttribute('aria-pressed', String(value === engine.UNKNOWN));
    getElementById('next').disabled = false;
    // 意向の「その他」: 隣の入力欄へ(30字まで。保存はしない。紙の「相談したいこと」に載る)
    if (question.id === 'intent' && value === 'other' && document.activeElement !== getElementById('intent-other')) getElementById('intent-other').focus();
    const unsure = value === engine.UNKNOWN, careful = needsCarefulFeedback(question, value);
    getElementById('answer-feedback').textContent = unsure ? messages.unknown : careful ? messages.serious : (question === municipalityQuestion ? `${value}を` : '') + messages.selected(getNextButtonLabel());
    if (question === municipalityQuestion) fitMap();
  }
  const getNextButtonLabel = () => findNextQuestionIndex(1) >= activeQuestionFlow.length ? '相談メモを見る' : '次へ';
  // 自由記述の欄は30字まで(2026-12-04、北川さん)。入力の途中でも30字を超えて表示しない。
  // (1) ふつうの入力と貼り付けは、入る前に、残りの字数の分だけを入れる。(2) 日本語の変換中は、30字を超えた瞬間に30字に切る(maxlength が変換中に効かないブラウザのため)
  const otherTextMaxLength = 30;
  const chars = text => [...text];
  function clampField(field, after) {
    const trimToMaxLength = () => { const characters = chars(field.value); if (characters.length > otherTextMaxLength) field.value = characters.slice(0, otherTextMaxLength).join(""); after(); };
    field.onbeforeinput = event => {
      if (event.isComposing || !event.data || !event.inputType.startsWith("insert")) return;
      const keep = chars(field.value).length - chars(field.value.slice(field.selectionStart, field.selectionEnd)).length;
      const room = otherTextMaxLength - keep, insertedCharacters = chars(event.data);
      if (insertedCharacters.length <= room) return;
      event.preventDefault();
      if (room > 0) { field.setRangeText(insertedCharacters.slice(0, room).join(""), field.selectionStart, field.selectionEnd, "end"); after(); }
    };
    field.oninput = trimToMaxLength;   // 変換中も、確定のあとも、30字を超えたら、その場で切る
    field.addEventListener("compositionend", trimToMaxLength);
    field.addEventListener("change", trimToMaxLength);
  }
  function showQuestion() {
    const question = activeQuestionFlow[currentQuestionIndex];
    showView('ask');
    pushHistory();
    resumeState = getHistoryState();
    const visibleQuestions = activeQuestionFlow.filter(candidate => !shouldSkipQuestion(candidate)), questionNumber = visibleQuestions.indexOf(question) + 1;
    getElementById('bar').max = visibleQuestions.length; getElementById('bar').value = questionNumber;
    getElementById('progress-text').textContent = `${questionNumber} / ${visibleQuestions.length}`;
    getElementById('phase-label').textContent = activeQuestionFlow === coreQuestionFlow ? '質問' : '回答の修正';
    // 進み具合の棒: 答えた所まで緑。今の位置に、チェックの丸
    // 進み具合は、区切りの無い1本の棒(2026-12-05、北川さん)。答えた所まで緑
    const fill = getElementById('step-segs').firstElementChild || getElementById('step-segs').appendChild(h('span', {}));
    fill.style.width = `${questionNumber / visibleQuestions.length * 100}%`;
    getElementById('step-knob').style.left = `${questionNumber / visibleQuestions.length * 100}%`;
    // 2問目(意向)は「わからない」を出さない(「まだ決めていない」「その他」と重なるため。2026-11-29、北川さん)
    getElementById('skip').hidden = !!question.multi || question.id === 'intent' || question === municipalityQuestion;   // 1問目も「わからない」を出さない(2026-12-03、北川さん)
    getElementById('skip').setAttribute('aria-pressed', String(answers[question.id] === engine.UNKNOWN));
    getElementById('next').hidden = !!question.multi;
    getElementById('next').disabled = !Object.prototype.hasOwnProperty.call(answers, question.id);
    setArrowLabel(getElementById('next'), getNextButtonLabel());
    getElementById('answer-feedback').textContent = answers[question.id] === engine.UNKNOWN ? messages.unknown : '';
    // Keep reusable controls outside the region being replaced.
    getElementById('unknown-home').append(getElementById('skip'));
    getElementById('map-home').append(getMapSvg());   // 地図も、置き場へ戻す(質問の中身を作り直すと消えるため)
    getElementById('multi-next')?.remove();
    const questionContainer = getElementById('ask'); questionContainer.replaceChildren(...(question.multi ? buildMultiSelectQuestion(question) : [
      h('p', {class:'select-kind'}, question === municipalityQuestion ? '地図から、1つ選んでください' : '1つ選んでください'),
      h('h2', {class:'qtitle',id:'question-title'}, question.label),
      // 1問目(市町村)の補足は、使い方の画面にあるので、ここでは出さない
      question.help && question !== municipalityQuestion ? h('p', {class:'question-help',id:'question-help'}, question.help) : null,
      h('div', {class:'opts',role:'group','aria-labelledby':'question-title'}, question.options.filter(option => option.value !== engine.UNKNOWN).map(option => {
        const button = h('button', {type:'button',class:'opt','data-value':option.value,'aria-pressed':String(answers[question.id] === option.value)}, h('span',{class:'option-mark','aria-hidden':'true'}), h('span',{},option.label));
        button.addEventListener('click', () => selectAnswer(question, option.value));
        return button;
      }))
    ]).filter(Boolean));
    // Unknown is an answer; both forward actions share the navigation row.
    if (!question.multi) questionContainer.querySelector('.opts').append(getElementById('skip'));
    if (question === municipalityQuestion) showMunicipalityMap(question, questionContainer);
    if (question.id === 'intent') {
      const otherInput = h("input", { type: "text", id: "intent-other", maxlength: "30", placeholder: "簡潔に", autocomplete: "off" });
      otherInput.value = answers.intent_other || '';
      // 右の端に「何文字 / 30」(北川さん)。日本語の変換の確定でも数え直す
      const characterCount = h('span', {class:'other-count', 'aria-hidden':'true'});
      const syncOtherInput = () => { answers.intent_other = [...otherInput.value].slice(0, otherTextMaxLength).join(""); characterCount.textContent = `${[...otherInput.value].length}/30`; };
      clampField(otherInput, syncOtherInput);   // 変換の確定、貼り付け、スマホのキーボードでも、30字に切って数え直す
      // Google フォームのように、「その他:」の行の中に入力欄。入力欄に入ると、「その他」を選んだことにする
      otherInput.addEventListener('focus', () => { if (answers.intent !== 'other') selectAnswer(question, 'other'); });
      const otherButton = questionContainer.querySelector('.opt[data-value="other"]');
      otherButton.lastChild.textContent = 'その他:';
      const otherRow = h('div', {class:'opt-other'});
      otherButton.replaceWith(otherRow);
      otherRow.append(otherButton, h('label', {for:'intent-other', class:'sr-only'}, 'その他の内容(30字まで)'), otherInput, characterCount);
      syncOtherInput();
    }
    if (question === vacancyQuestion) questionContainer.querySelector('.opts').insertBefore(yearRow(question), getElementById('skip'));
    if (question.multi) document.querySelector('.question-controls').append(getElementById('multi-next'));
    else if (question.help && question !== municipalityQuestion) questionContainer.querySelector('.opts').setAttribute('aria-describedby', 'question-help');
    const title = questionContainer.querySelector('.qtitle'); title.setAttribute('tabindex','-1'); title.focus({preventScroll:true});
    getElementById('back').textContent = currentQuestionIndex === 0 ? (returnToResult ? '← 結果に戻る' : '← トップに戻る') : '← 前の質問へ';
  }
  // 年のプルダウンの行(2026-12-05、北川さん)。年を選ぶとこの行を選んだことにし、年を選んだときだけ「次へ」を押せる
  function yearRow(question) {
    const field = h("select", { id: "vacancy-year", autocomplete: "off" });
    field.append(h("option", { value: "" }, "年を選ぶ"), ...yearOptions().map(option => h("option", { value: option.value }, option.label)));
    const currentYear = vacancyYear(answers.vacancy);
    field.value = currentYear || "";
    const pick = h("button", { type: "button", id: "vacancy-pick", class: "opt-y", "aria-pressed": String(!!currentYear) }, h("span", { class: "option-mark", "aria-hidden": "true" }), h("span", { class: "sr-only" }, "年を選ぶ"));
    const sync = () => {
      const selectedYear = vacancyYear(field.value);
      if (selectedYear) { selectAnswer(question, selectedYear); return; }
      for (const answerKey of ['vacancy', 'vacant_since', 'status', 'vacant_years']) delete answers[answerKey];   // 前の答えを残さない(紙と回答の修正が食い違わないように)
      document.querySelectorAll('#ask .opt').forEach(button => button.setAttribute('aria-pressed', 'false'));
      pick.setAttribute("aria-pressed", "false");
      getElementById('skip').setAttribute('aria-pressed', 'false');
      getElementById('next').disabled = true;
      getElementById('answer-feedback').textContent = '';
      getElementById('year-suffix').textContent = yearSuffix(field.value);
    };
    field.addEventListener("change", sync);
    // 丸を押したら、プルダウンを開く(開けないブラウザでは、プルダウンに移るだけ)。年がすでに選ばれていれば、その年を答えにする
    pick.addEventListener("click", () => {
      if (vacancyYear(field.value)) { selectAnswer(question, field.value); return; }
      field.focus(); try { field.showPicker(); } catch (error) { /* 開けない環境 */ }
    });
    return h("div", { class: "opt-other opt-year" }, pick, h("label", { for: "vacancy-year", class: "sr-only" }, "空き家になった年"), field,
      h("span", { class: "year-suffix", id: "year-suffix" }, yearSuffix(currentYear)));
  }

  // 1問目: 福井県の地図だけで選ぶ(一覧と「わからない」は置かない。2026-12-03、北川さん)。
  // 地図は、起動のときに1回だけ作り、#map-home に置く。市町村の形そのものがボタン(Tab で移り、Enter かスペースで選ぶ)。
  // SVG の要素は、名前空間と要素名を、どちらも書いたままの形で作る(計算した名前で要素を作らない)
  const svgFactories = {
    svg: () => document.createElementNS("http://www.w3.org/2000/svg", "svg"),
    path: () => document.createElementNS("http://www.w3.org/2000/svg", "path"),
    text: () => document.createElementNS("http://www.w3.org/2000/svg", "text"),
  };
  const createSvgElement = (tagName, attributes) => { const element = svgFactories[tagName](); for (const [attribute, value] of Object.entries(attributes)) element.setAttribute(attribute, value); return element; };
  const getMapSvg = () => document.querySelector('.mun-svg');
  function updateMapSelection(value) {
    getMapSvg().querySelectorAll('[data-area]').forEach(element => {
      const isSelected = element.dataset.area === value;
      element.classList.toggle('on', isSelected);
      if (element.hasAttribute('aria-pressed')) element.setAttribute('aria-pressed', String(isSelected));
    });
  }
  function showMunicipalityMap(question, questionContainer) {
    updateMapSelection(answers.municipality);
    getElementById('unknown-home').append(getElementById('skip'));   // 「わからない」は1問目に出さない(次の質問のために、元の置き場へ戻す)
    const mapContainer = h('div', {class:'mun-map'});
    questionContainer.querySelector('.opts').replaceWith(mapContainer);
    mapContainer.append(getMapSvg());
    requestAnimationFrame(fitMap);
  }
  // 1問目を、スクロールせずに1画面に収める(2026-12-04、北川さん): はみ出す高さの分だけ、地図を低くする。
  // 地図の字が小さくなりすぎないよう、高さは MAP_MIN_PX より下げない(それより低い画面では、少しスクロールする)。幅600px未満(スマホ)は、幅で決まるので触らない
  const minMapHeightPx = 260;
  function fitMap() {
    const mapSvgElement = getMapSvg();
    if (!mapSvgElement) return;
    mapSvgElement.style.maxHeight = "";
    if (!mapSvgElement.closest('#ask-view') || getElementById('ask-view').hidden || innerWidth < 600) return;
    for (let attempt = 0; attempt < 4; attempt++) {   // 地図を低くすると、ほかの行の折り返しも変わるので、収まるまで数回だけ測り直す
      const over = document.documentElement.scrollHeight - innerHeight, mapH = mapSvgElement.getBoundingClientRect().height;
      if (over <= 0 || mapH <= minMapHeightPx) return;
      mapSvgElement.style.maxHeight = Math.max(minMapHeightPx, Math.floor(mapH - over)) + "px";
    }
  }
  // 焦点の枠は、市町村の形をなぞる線を、ほかの市町村より上に重ねて描く(隣の線に隠れないように)
  function initializeMap() {
    const mapData = appData.map, emptyMapPath = 'M 0 0';
    const svg = createSvgElement('svg', { viewBox: `0 0 ${mapData.width} ${mapData.height}`, role: 'group', 'aria-labelledby': 'question-title', class: 'mun-svg' });
    const focusPaths = [createSvgElement('path', { class: 'mun-focus mun-focus-outer', 'aria-hidden': 'true', d: emptyMapPath }), createSvgElement('path', { class: 'mun-focus mun-focus-inner', 'aria-hidden': 'true', d: emptyMapPath })];
    const setFocusOutline = pathData => focusPaths.forEach(outline => outline.setAttribute('d', pathData || emptyMapPath));
    for (const area of mapData.areas) {
      const path = createSvgElement('path', { d: area.d, class: 'mun-area', 'data-area': area.name, role: 'button', tabindex: '0', 'aria-label': area.name, 'aria-pressed': 'false' });
      const selectArea = () => selectAnswer(municipalityQuestion, area.name);
      path.addEventListener('click', selectArea);
      path.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectArea(); } });
      path.addEventListener('focus', () => setFocusOutline(path.matches(':focus-visible') ? area.d : ''));
      path.addEventListener('blur', () => setFocusOutline(''));
      // マウスを重ねた市町村は、ページの濃い緑(ボタンと同じ色)にし、名前を白にする(名前の文字にも色を付けるため、CSS の :hover でなく印で)
      const setHover = isHovered => svg.querySelectorAll(`[data-area="${area.name}"]`).forEach(element => element.classList.toggle('hover', isHovered));
      path.addEventListener('pointerenter', event => { if (event.pointerType === 'mouse') setHover(true); });
      path.addEventListener('pointerleave', () => setHover(false));
      svg.append(path);
    }
    svg.append(...focusPaths);
    for (const area of mapData.areas) {
      const areaLabel = createSvgElement('text', { x: area.label[0], y: area.label[1], class: 'mun-label', 'data-area': area.name, 'aria-hidden': 'true' });
      areaLabel.textContent = area.name;
      svg.append(areaLabel);
    }
    getElementById('map-home').append(svg);
  }
  // 複数選択の質問(困っていること、窓口で相談したいこと)。チェック欄(標準の部品なので、キーボードと読み上げに対応)。
  // 選んだ順に answers[q.id] へ入れる。「その他」の文は answers[q.id + "_other"]、入力欄の id は q.id + "-other"
  const selectedValuesByQuestion = { asks: engine.selectedAsks, troubles: engine.selectedTroubles };
  function buildMultiSelectQuestion(question) {
    const questionId = question.id, otherKey = questionId + "_other", otherId = questionId + "-other";
    if (!Array.isArray(answers[questionId])) answers[questionId] = selectedValuesByQuestion[questionId](answers);
    // いくつでも選べる(2026-11-29、北川さん。選んだ数の表示と、上限で押せなくする仕組みは、やめた)
    const items = question.options.map(option => {
      const checkbox = h("input", { type: "checkbox", value: option.value });
      checkbox.checked = answers[questionId].includes(option.value);
      const sync = () => {
        answers[questionId] = answers[questionId].filter(id => id !== option.value);
        if (checkbox.checked) answers[questionId].push(option.value);
      };
      checkbox.addEventListener("change", sync);
      if (option.value !== "other") return h("li", {}, h("label", { class: "check" }, checkbox, h("span", {}, option.label)));
      // 「その他」(2026-12-04、北川さん): 2問目の「その他」と同じ形。行の中に下線だけの入力欄(30字まで、保存も送信もしない)。入力欄に入ると、チェックが付く
      // 入力欄は、セキュリティの検査が一字一句で許す形だけ。id は書いたまま(計算しない)
      const field = questionId === "troubles"
        ? h("input", { type: "text", id: "troubles-other", maxlength: "30", placeholder: "簡潔に", autocomplete: "off" })
        : h("input", { type: "text", id: "asks-other", maxlength: "30", placeholder: "簡潔に", autocomplete: "off" });
      field.value = answers[otherKey] || "";
      const count = h("span", { class: "other-count", "aria-hidden": "true" });
      const keep = () => { answers[otherKey] = [...field.value].slice(0, otherTextMaxLength).join(""); count.textContent = `${[...field.value].length}/30`; };
      clampField(field, keep);
      field.addEventListener("focus", () => { if (!checkbox.checked) { checkbox.checked = true; sync(); } });
      keep();
      return h("li", {}, h("div", { class: "check check-other" }, h("label", {}, checkbox, h("span", {}, "その他:")),
        h("label", { for: otherId, class: "sr-only" }, "その他の内容(30字まで)"), field, count));
    });
    const submitButton = h("button", { type: "button", id: "multi-next", class: "primary" });
    setArrowLabel(submitButton, getNextButtonLabel());   // 最後の質問なら「相談メモを見る」、そうでなければ「次へ」
    submitButton.addEventListener("click", () => submitAnswerAndAdvance(question, null));
    return [h("p", { class: "select-kind" }, "いくつでも選べます"), h("h2", { class: "qtitle", id: "multi-title" }, question.label),
      h("fieldset", { class: "multi", "aria-labelledby": "multi-title" }, h("ul", { class: "checklist" }, items)),
      h("div", { class: "row" }, submitButton)];
  }
  function submitAnswerAndAdvance(question, value) {
    if (!question.multi) answers[question.id] = value;
    if (question === vacancyQuestion) setVacancy(value);
    // 「次へ」の時点で、「その他」の欄の文を、もう一度読み取る(入力の合図を取りこぼしても、紙に載るように)
    if (question.id === "intent" && getElementById("intent-other")) answers.intent_other = [...getElementById("intent-other").value].slice(0, otherTextMaxLength).join("");
    if (question.multi && getElementById(question.id + "-other")) answers[question.id + "_other"] = [...getElementById(question.id + "-other").value].slice(0, otherTextMaxLength).join("");
    if (question.id === "status" && value === "soon") delete answers.vacant_years;
    const nextIndex = findNextQuestionIndex(1);
    if (nextIndex < activeQuestionFlow.length) { currentQuestionIndex = nextIndex; showQuestion(); } else showResult();
  }

  function showResult() {
    returnToResult = true;
    showView("result");
    pushHistory();
    resumeState = {view:'result',sid: sessionId};
    getElementById('result-message').textContent = messages.result;
    selectResultTab("paper");
    getElementById("restart-confirm").hidden = true;
    getElementById("result-title").focus({ preventScroll: true });
    // 回答の修正: 質問の順にボタンを並べる(追加の質問は2026-12-05に廃止したので、見出しで分けない)
    const summary = getElementById("summary"); summary.replaceChildren();
    const coreBox = h("div", { class: "chips" });
    [municipalityQuestion, ...coreQuestionIds.map(getCoreQuestion)].forEach(question => {
      const value = answers[question.id], hasKnownAnswer = value && value !== engine.UNKNOWN;
      const chip = h("button", { type: "button", class: "chip" + (hasKnownAnswer ? "" : " unset"), text: `${question.short || engine.summaryLabel(question.id) || getShortQuestionLabel(question)}: ` + (hasKnownAnswer ? getOptionLabel(question, value) : value === engine.UNKNOWN ? "わからない" : "未回答") });
      chip.dataset.question = question.id;
      chip.addEventListener("click", () => { activeQuestionFlow = [question]; currentQuestionIndex = 0; showQuestion(); });
      coreBox.append(chip);
      if (question === municipalityQuestion) {   // 困っていることは、市町村のすぐ後ろ(2026-12-05)
        const troubleChip = h("button", { type: "button", class: "chip", text: `困っていること: ${engine.selectedTroubles(answers).length}件` });
        troubleChip.dataset.question = "troubles";
        troubleChip.addEventListener("click", () => { activeQuestionFlow = [troubleQuestion]; currentQuestionIndex = 0; showQuestion(); });
        coreBox.append(troubleChip);
      }
    });
    const selectedCount = engine.selectedAsks(answers).length;
    const consultChip = h("button", { type: "button", class: "chip", text: `窓口で相談したいこと: ${selectedCount}件` });
    consultChip.dataset.question = "asks";
    consultChip.addEventListener("click", () => { activeQuestionFlow = [consultQuestion]; currentQuestionIndex = 0; showQuestion(); });
    coreBox.append(consultChip);
    summary.append(coreBox);
    renderResultContent();
  }
  function getOptionLabel(question, value) {
    if (question === vacancyQuestion && vacancyYear(value)) return value === earlierYearsValue ? "1989年以前から" : `${value}年ごろから`;
    const option = question.options.find(candidate => candidate.value === value); return option ? option.label : value;
  }
  function getShortQuestionLabel(question) { return question.label.replace(/は$|を$|ですか$/, ""); }

  // ---- 表示 ----

  // 最初の一歩: 固定の安全側の文。窓口の課、所在地、電話、メール、公式ページは、人が確認表で確かめた市町村の、確かめた項目だけ(2026-12-03、12-05)
  // 所在地は、押すと Google マップで開く(画面に地図は埋め込まない。押したときだけ、市役所・町役場の名前が Google に送られる)
  // 所在地の文字で探すと地点の印だけになるので、「福井県」と役所の名前で探し、その役所が選ばれた状態で開く(2026-12-05、北川さん)。
  // 17市町村すべてで、確認表の所在地と同じ庁舎が選ばれることを確かめた(2026-12-05)。永平寺町だけは「本庁舎」を足さないと候補の一覧になる
  const mapSearchUrl = "https://www.google.com/maps/search/?api=1&query=";
  const mapSearchExtraWords = { "永平寺町": "本庁舎" };
  const mapQuery = municipality => ["福井県" + engine.officeOf(municipality), mapSearchExtraWords[municipality]].filter(Boolean).join(" ");
  function deskInfo(contactWindow) {
    const rows = [["窓口", contactWindow.desk]];
    if (contactWindow.address) rows.push(["所在地", h("a", { href: mapSearchUrl + encodeURIComponent(mapQuery(contactWindow.municipality)), target: "_blank", rel: "noopener noreferrer" },
      contactWindow.address.replace(/\s+/g, " "))]);   // 全角の空白なども、画面では半角1つにそろえる(データは人が書いたまま)
    if (contactWindow.phone) rows.push(["電話", h("a", { href: "tel:" + contactWindow.phone.replace(/-/g, "") }, contactWindow.phone)]);
    // メール: アドレスを公開している市町村はアドレス(押すとメールの画面)、していない市町村は、窓口のページと同じサイトの問い合わせフォーム
    if (contactWindow.email) rows.push(["メール", h("a", { href: "mailto:" + contactWindow.email }, contactWindow.email)]);
    else if (contactWindow.mail_form) rows.push(["メール", h("a", { href: contactWindow.mail_form, target: "_blank", rel: "noopener noreferrer" }, "問い合わせフォームを開く")]);
    return h("dl", { class: "desk-info" }, rows.map(([label, content]) => [h("dt", {}, label), h("dd", {}, content)]));
  }
  function renderFirstStep() {
    const firstStep = engine.firstStep([], [], answers), contactWindow = engine.windowFor(appData.windows, answers);
    getElementById("first-step").replaceChildren(h("p", { class: "label" }, "最初の一歩"), h("h3", { id: "first-step-title" }, firstStep.title),
      contactWindow ? deskInfo(contactWindow) : "", contactWindow ? h("p", { class: "first-step-link" }, createOfficialLink(contactWindow.url, `${contactWindow.municipality}の窓口の公式ページを開く`)) : "");
  }

  // ---- 紙(A4)。選んだ版だけを作る。印刷では、この中身だけが出る ----
  // 紙は1種類(2026-12-03、北川さん)。答えた項目は、すべて載せる(engine の detail の上限)。行が多いときだけ、紙の字を詰める形(.compact)にする
  const paperVersion = "detail";
  const paperHeadings = { troubles: "困っていること", status: "家の状況", hand: "空き家に関する詳細はこちらにご記入ください", asks: "窓口で相談したいこと", bring: "用意しておくと良いもの(あるものに ✓)" };
  const createPaperSection = (key, ...children) => h("section", { class: "psec" }, h("h4", {}, paperHeadings[key]), children);
  const createChecklist = (list, className) => h("ul", { class: "checks " + (className || "") }, list.map(text => h("li", {}, h("span", { "aria-hidden": "true" }, "□ "), text)));

  // 紙の形は、engine の buildPaper が決める。窓口の欄、最初の一歩、制度、免責は、紙に出さない
  function buildPaperDom(paperData) {
    return [
      h("header", {}, h("h3", {}, paperData.title), h("p", { class: "pdate" }, `作成日 ${paperData.date}`)),
      // 困っていること(2026-12-05、北川さん): 本人が選んだ事実なので、□ は付けず「・」。短い文を1行に詰めて並べる。何も選んでいなければ、欄を出さない。
      // 「その他」を選んで書かなかったときは、「その他:」の後ろに手書きの線
      paperData.troubles.length ? createPaperSection("troubles", h("ul", { class: "troubles" }, paperData.troubles.map(trouble => h("li", trouble === engine.OTHER_ASK_BLANK ? { class: "ask-blank" } : {},
        h("span", { "aria-hidden": "true" }, "・"), trouble, trouble === engine.OTHER_ASK_BLANK ? h("span", { class: "rule" }) : null)))) : null,
      createPaperSection("status", h("dl", { class: "pstatus" }, paperData.status.map(statusRow => [h("dt", {}, statusRow.label), h("dd", {}, statusRow.value)]))),
      // 手書き欄は、入力欄ではなく、罫線だけ
      // 管理の状況は、□を手で付ける(画面では聞かない。2026-12-05、北川さん)。note は罫線の後ろの小さな添え書き
      createPaperSection("hand", paperData.handwriting.map(handwritingField => handwritingField.group
        ? h("div", { class: "hw hw-group" }, handwritingField.group.map((groupLabel, index) => [h("span", index ? { class: "hw-l" } : {}, groupLabel), h("span", { class: "rule" })]))
        : handwritingField.choices
        ? h("div", { class: "hw hw-choice" }, h("span", {}, handwritingField.label), h("span", { class: "choices" }, handwritingField.choices.map(choice => h("span", {}, h("span", { "aria-hidden": "true" }, "□ "), choice))))
        : Array.from({ length: handwritingField.lines || 1 }, (_, lineIndex) => h("div", { class: "hw" + (lineIndex ? " hw2" : "") }, h("span", lineIndex ? { "aria-hidden": "true", class: "ghost" } : {}, handwritingField.label), h("span", { class: "rule" }),
          handwritingField.note && !lineIndex ? h("span", { class: "hw-note" }, `(${handwritingField.note})`) : null)))),
      // 「その他」を選んで書かなかったときは、「その他:」の後ろに手書きの線
      // 載せる文が1つも無いとき(何も選ばず、答え由来の文も無い)は、欄を出さない(2026-12-05、北川さん)
      paperData.asks.length ? createPaperSection("asks", h("ul", { class: "checks" }, paperData.asks.map(askText => h("li", askText === engine.OTHER_ASK_BLANK ? { class: "ask-blank" } : {}, h("span", { "aria-hidden": "true" }, "□ "), askText,
        askText === engine.OTHER_ASK_BLANK ? h("span", { class: "rule" }) : null)))) : null,
      createPaperSection("bring", createChecklist(paperData.bring, "bring"))].filter(Boolean);   // 欄を出さないとき(困っていること)の null を除く
  }
  // 紙の形(2026-12-04、北川さん): 行が多いと詰めた形、行が少ないときは、ゆったりした形(大きい字、広い行間、高い手書き欄)。
  // 区切りは実測(家の状況の2行が折り返す厳しい条件で、A4 1枚に10pt以上の余白が残る行の数。紙の余白の試験で確かめる):
  // 紙の形は5つ(2026-12-05、北川さん。欄の間を広げ、中くらいの量の紙で下に大きな余白を残さないように、ふつうと詰めた形の間に snug を足した)。
  // 家の状況、窓口で相談したいこと、困っていることの行の合計で決める: 4行まで roomy(13.5pt)、8行まで comfy(12.75pt)、13行まで ふつう(12pt)、
  // 17行まで snug(11.5pt)、それより多いと compact(11pt。いちばん多い紙は23行)。どの境目も、実ブラウザで余白10pt以上を確かめた(紙の余白の試験)
  const paperLayoutSteps = [[4, "roomy"], [8, "comfy"], [13, ""], [17, "snug"]];
  // 困っていることの行の数の見積もり。欄が1つ増える分(見出しと欄の間の余白)の2行と、文の字数(区切りを含む)を1行24字で割った数。
  // 1行24字は、いちばん大きい字(roomy)でも1行に入る字数より少なめの、安全側の数
  const troubleLines = list => list.length ? 2 + Math.ceil(list.reduce((total, trouble) => total + [...trouble].length + 2, 0) / 24) : 0;
  function paperLayout(paperData) {
    const lines = paperData.status.length + paperData.asks.length + troubleLines(paperData.troubles);
    const step = paperLayoutSteps.find(([maxLines]) => lines <= maxLines);
    return step ? step[1] : "compact";
  }
  function renderPaper() {
    const paperData = engine.buildPaper(answers, questions, municipalityQuestion, appData.measures, appData.steps, getLocalDate(), paperVersion);
    getElementById("paper").className = "paper " + paperLayout(paperData);
    getElementById("paper").replaceChildren(...buildPaperDom(paperData));
  }

  // トップの見本(PCで、答える前に「何ができるか」を見せる)。架空の答えで作り、印刷や回答には使わない
  const sampleAnswerLabels = ["福井市", "売りたい", "済んでいない", "複数いて、まだ話し合えていない"];
  const sampleConsultLabels = ["売買や賃貸について", "相続や登記について"];   // 2026-12-05: 選択肢を坂井市の相談受付シートの項目にした
  const sampleTroubleLabels = ["建物の傷み(屋根や外壁など)", "近所への迷惑(草木、害虫、においなど)"];   // 2026-12-05
  function renderSample() {
    const sampleAnswers = {};
    for (const question of [municipalityQuestion, ...questions]) { const option = (question.options || []).find(option => sampleAnswerLabels.includes(option.label)); if (option && !(question.id in sampleAnswers)) sampleAnswers[question.id] = option.value; }
    sampleAnswers.asks = consultQuestion.options.filter(option => sampleConsultLabels.includes(option.label)).map(option => option.value);
    sampleAnswers.troubles = troubleQuestion.options.filter(option => sampleTroubleLabels.includes(option.label)).map(option => option.value);
    document.querySelectorAll(".sample-paper").forEach(element => element.replaceChildren(...buildPaperDom(engine.buildPaper(sampleAnswers, questions, municipalityQuestion, appData.measures, appData.steps, getLocalDate(), paperVersion))));
  }

  // タブ(相談メモ、回答の修正。2026-12-03、北川さん。「更に詳しく答える」は2026-12-05に廃止): 矢印キー、Home、End で動かすと、選ぶ。選んだタブだけが Tab キーで止まる
  const resultTabs = [["paper", "paper"], ["review", "review"]];
  let selectedTab = "paper";
  function selectResultTab(kind) {
    selectedTab = kind;
    for (const [tabName, panel] of resultTabs) { const tab = getElementById("tab-" + tabName), isSelected = tabName === kind; tab.setAttribute("aria-selected", String(isSelected)); tab.tabIndex = isSelected ? 0 : -1; getElementById(panel).hidden = !isSelected; }
  }
  function handleTabKey(event) {
    const kinds = resultTabs.map(tabEntry => tabEntry[0]), index = kinds.indexOf(selectedTab), tabCount = kinds.length;
    const targetKind = { ArrowRight: kinds[(index + 1) % tabCount], ArrowLeft: kinds[(index + tabCount - 1) % tabCount], Home: kinds[0], End: kinds[tabCount - 1] }[event.key];
    if (!targetKind) return;
    event.preventDefault(); selectResultTab(targetKind); getElementById("tab-" + targetKind).focus();
  }

  function renderResultContent() {
    renderFirstStep();
    renderPaper();
  }

  function init() {
    document.querySelectorAll("summary").forEach(addSummaryToggle);
    initializeMap();
    renderSample();
    // トップの見本(PC): 画面の高さに収まるまでだけ、見本を縮める(大きい画面では、使い方の画面の見本と同じ大きさ)
    const fitSample = () => {
      const figure = document.querySelector(".start-sample"), paper = figure && figure.querySelector(".sample-paper");
      if (!paper) return;
      figure.style.width = figure.style.flexBasis = ""; paper.style.zoom = "";
      if (getElementById("start-view").hidden || !figure.offsetParent) return;
      const mainStyle = getComputedStyle(document.querySelector("main"));
      const availableHeight = innerHeight - document.querySelector(".site-header").offsetHeight - document.querySelector(".site-footer").offsetHeight
        - parseFloat(mainStyle.paddingTop) - parseFloat(mainStyle.paddingBottom) - figure.querySelector("figcaption").offsetHeight - 16;
      const paperHeight = paper.getBoundingClientRect().height, scale = Math.min(1, availableHeight / paperHeight);
      if (scale < 1) { figure.style.width = figure.style.flexBasis = figure.getBoundingClientRect().width * scale + "px"; paper.style.zoom = String(parseFloat(getComputedStyle(paper).zoom) * scale); }
    };
    addEventListener("resize", fitSample);
    addEventListener("resize", fitMap);
    fitStartSample = fitSample;
    // 文字の大きさ(小、中、大)。html の文字の大きさを % で変える(ブラウザの設定も効いたまま)。保存はしない
    document.querySelectorAll(".size-switch button").forEach(sizeButton => sizeButton.addEventListener("click", () => {
      document.documentElement.dataset.size = sizeButton.dataset.size;
      document.querySelectorAll(".size-switch button").forEach(button => button.setAttribute("aria-pressed", String(button === sizeButton)));
      fitSample(); fitMap();
    }));
    getElementById("print").addEventListener("click", () => { selectResultTab("paper"); window.print(); });   // 印刷は、いつも相談メモ
    // PDF に保存するときのファイル名は、ページの題になる。印刷の間だけ、短い題にする(2026-12-04、北川さん)
    const pageTitle = document.title;
    addEventListener("beforeprint", () => { document.title = "空き家相談メモ"; });
    addEventListener("afterprint", () => { document.title = pageTitle; });
    for (const [tabName] of resultTabs) getElementById("tab-" + tabName).addEventListener("click", () => selectResultTab(tabName));
    getElementById("tabs").addEventListener("keydown", handleTabKey);
    const updateNetworkMessage = () => { getElementById("net").textContent = navigator.onLine ? "" : "今は電波がありません。この画面は、そのまま使えます。"; };
    addEventListener("online", updateNetworkMessage); addEventListener("offline", updateNetworkMessage); updateNetworkMessage();
    getElementById('skip').addEventListener('click', () => selectAnswer(activeQuestionFlow[currentQuestionIndex], engine.UNKNOWN));
    getElementById('next').addEventListener('click', () => { if (Object.prototype.hasOwnProperty.call(answers, activeQuestionFlow[currentQuestionIndex].id)) submitAnswerAndAdvance(activeQuestionFlow[currentQuestionIndex], answers[activeQuestionFlow[currentQuestionIndex].id]); });
    getElementById('resume').addEventListener('click', () => { if (resumeState) { const historyState = resumeState; restoreHistory(historyState); pushHistory(); } });
    // やり直し: 押したあと、画面の中で確認を出す(すぐには消さない)
    getElementById('restart-open').addEventListener('click', () => { getElementById('restart-confirm').hidden = false; getElementById('restart-text').focus(); });
    getElementById('restart-cancel').addEventListener('click', () => { getElementById('restart-confirm').hidden = true; getElementById('restart-open').focus(); });
    getElementById("back").addEventListener("click", () => {
      const previousIndex = findNextQuestionIndex(-1);
      if (previousIndex >= 0) { currentQuestionIndex = previousIndex; showQuestion(); }
      else if (returnToResult) { activeQuestionFlow = coreQuestionFlow; showResult(); }
      else showStart();
    });
    // 左上のロゴ: トップに戻る(答えは消さない。トップに「続きから再開する」が出る)
    getElementById("home-link").addEventListener("click", event => { event.preventDefault(); if (getElementById("start-view").hidden) showStart(); });
    getElementById("guide-link").addEventListener("click", event => { event.preventDefault(); if (getElementById("guide-view").hidden) showGuide(); });
    getElementById("guide-back").addEventListener("click", () => history.back());
    getElementById("start").addEventListener("click", () => { returnToResult = false; activeQuestionFlow = coreQuestionFlow; currentQuestionIndex = 0; showQuestion(); });
    // やり直し: 答えを消し、質問1に戻す。新しい sid で、古い履歴の結果の画面は、出さない
    getElementById("restart").addEventListener("click", () => { for (const answerKey of Object.keys(answers)) delete answers[answerKey]; resumeState = null; selectResultTab("paper"); getElementById("restart-confirm").hidden = true; sessionId = Math.random().toString(36).slice(2); activeQuestionFlow = coreQuestionFlow; currentQuestionIndex = 0; returnToResult = false; showQuestion(); });
    // ブラウザ・スマホの「戻る」「進む」: 履歴の状態から、同じ画面を復元する
    addEventListener("popstate", event => restoreHistory(event.state));
    // 開きっぱなしで日付が変わったとき、紙の作成日を直す
    let day = getLocalDate();
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && getLocalDate() !== day && !getElementById("result-view").hidden) { day = getLocalDate(); renderResultContent(); }
    });
    isRestoringHistory = true; showStart(); isRestoringHistory = false;
    history.replaceState(getHistoryState(), "");
  }
  init();
  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) navigator.serviceWorker.register("sw.js").catch(() => {});
})();
