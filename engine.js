/* あきやナビ 判定のコア(JavaScript版)。通信はしない。ブラウザでも Node でも動く。
 * 開発用に、同じ判定を Python でも書いてあり(提出物には入れていない)、同じ入力で結果が同じことを、開発側のテストで比べている。 */
(function (root) {
  "use strict";
  const UNKNOWN = "unknown", OTHER = "other", OUTSIDE = "outside", WINDOW = "window";
  const PREF = "県全体", ALL = "全地域";
  const LIKELY = "likely", CHECK = "check", NO = "no";
  const CATEGORY_ORDER = ["相談窓口", "補助金", "空き家バンク", "手続き", "その他"];
  const STALE_DAYS = 45;

  function checkCondition(c, answers) {
    if (c.q === WINDOW) return "unknown";   // 質問ではない「窓口で確認する条件」。何を答えても、いつも確認が必要
    let a = answers[c.q];
    if (c.q === "intent" && a === "other") a = "undecided";   // 「その他」は、判定では「まだ決めていない」と同じに扱う(手書きで中身を書くため)
    if (a === undefined || a === null || a === "" || a === UNKNOWN) return "unknown";
    if (Array.isArray(c.to_check_in) && c.to_check_in.includes(a)) return "unknown";
    if (c.in.length && !c.in.includes(a)) return "no";
    if (c.not_in.length && c.not_in.includes(a)) return "no";
    return "yes";
  }

  function matchConditions(conds, answers) {
    const met = [], toCheck = [], failed = [];
    for (const c of conds) {
      let r = checkCondition(c, answers);
      if (r === "no" && c.soft) r = "unknown";
      (r === "yes" ? met : r === "unknown" ? toCheck : failed).push(c.label);
    }
    const status = failed.length ? NO : toCheck.length ? CHECK : LIKELY;
    return { status, met, to_check: toCheck, failed };
  }

  function cityScopes(items) {
    return new Set(items.map(i => i.scope).filter(s => s !== PREF && s !== ALL));
  }

  function inScope(scope, municipality, many) {
    if (scope === ALL) return true;
    if (municipality === OUTSIDE) return false;
    if (scope === PREF) return true;
    if (!municipality || municipality === UNKNOWN) return !many;
    return municipality === scope;
  }

  function isExpired(m, today) {
    return !!(today && m.valid_until && m.valid_until < today);
  }

  function dayNumber(iso) {
    const [y, mo, d] = iso.split("-").map(Number);
    return Date.UTC(y, mo - 1, d) / 86400000;
  }

  function isStale(m, today, days) {
    if (!(today && m.verified && m.confirmed_date)) return false;
    return dayNumber(today) - dayNumber(m.confirmed_date) > (days === undefined ? STALE_DAYS : days);
  }

  function cmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; }

  function evaluateMeasures(measures, answers, today) {
    const mun = answers.municipality;
    const many = cityScopes(measures).size >= 2;
    const unknownMun = !mun || mun === UNKNOWN;
    const out = [];
    for (const m of measures) {
      if (!inScope(m.scope, mun, many)) continue;
      if (isExpired(m, today)) {
        out.push({ measure: m, match: { status: NO, met: [], to_check: [], failed: [`受付・開催の期限(${m.valid_until})が過ぎています`] } });
        continue;
      }
      let r = matchConditions(m.conditions, answers);
      if (m.scope !== PREF && unknownMun && r.status === LIKELY) {
        r = { status: CHECK, met: r.met, to_check: [`家が「${m.scope}」にあること`], failed: r.failed };
      } else if (m.scope !== PREF && unknownMun && r.status === CHECK) {
        r = { status: CHECK, met: r.met, to_check: [`家が「${m.scope}」にあること`].concat(r.to_check), failed: r.failed };
      }
      out.push({ measure: m, match: r });
    }
    const order = { likely: 0, check: 1, no: 2 };
    const cat = (c) => { const i = CATEGORY_ORDER.indexOf(c); return i < 0 ? CATEGORY_ORDER.length : i; };
    out.sort((x, y) =>
      cmp(order[x.match.status], order[y.match.status]) ||
      cmp(cat(x.measure.category), cat(y.measure.category)) ||
      cmp(x.measure.scope === PREF ? 1 : 0, y.measure.scope === PREF ? 1 : 0) ||
      cmp(x.measure.measure_id, y.measure.measure_id));
    return out;
  }

  function evaluateSteps(steps, answers) {
    const mun = answers.municipality;
    const many = cityScopes(steps).size >= 2;
    const out = steps.filter(s => inScope(s.scope, mun, many))
      .map(s => ({ step: s, match: matchConditions(s.conditions, answers) }))
      .filter(r => r.match.status !== NO);
    out.sort((a, b) => cmp(a.step.priority, b.step.priority) || cmp(a.step.step_id, b.step.step_id));
    return out;
  }

  function collectDocuments(results) {
    const out = new Map();
    for (const r of results) {
      if (r.match.status !== LIKELY && r.match.status !== CHECK) continue;
      for (const d of r.measure.documents || []) {
        if (!out.has(d)) out.set(d, []);
        if (!out.get(d).includes(r.measure.name)) out.get(d).push(r.measure.name);
      }
    }
    return Array.from(out.entries());
  }

  function unmatchedMunicipality(measures, answers) {
    const mun = answers.municipality;
    if (!mun || mun === UNKNOWN) return false;
    if (mun === OTHER || mun === OUTSIDE) return true;
    return !measures.some(m => m.scope === mun);
  }

  function municipalitiesOf(measures) {
    const seen = [];
    for (const m of measures) if (m.scope !== PREF && !seen.includes(m.scope)) seen.push(m.scope);
    return seen;
  }

  // 1問目。福井県内の17の市町村(data.js の municipalities)。画面では、福井県の地図で選ぶ(2026-12-03)。「わからない」は無い
  function municipalityQuestion(municipalities) {
    return {
      id: "municipality", label: "家があるのは、どの市町村ですか",
      options: municipalities.map(m => ({ value: m, label: m })),
      help: "",
    };
  }

  // 人が確認表で確かめた、市町村の窓口(data.js の windows)。無ければ null(画面にリンクを出さない)。
  // URL の形(https、公式のホスト)は、取り込みの道具と、配布の前の検査で確かめる
  function windowFor(windows, answers) {
    const mun = answers.municipality;
    return isBlank(mun) ? null : (windows || []).find(w => w.municipality === mun) || null;
  }

  function optionLabel(q, v) {
    const o = q.options.find(o => o.value === v);
    return o ? o.label : v;
  }

  function evaluateTopics(topics, questions, answers) {
    return topics.map(t => {
      const v = answers[t.q];
      const q = questions.find(q => q.id === t.q);
      return { topic: t, state: (v === undefined || v === null || v === "" || v === UNKNOWN) ? null : optionLabel(q, v) };
    });
  }

  // ---- A4の紙。紙には、利用者の答えと、安全側の一般的な文だけを載せる(URLも載せない)。
  // 金額、条件、期限、電話、時間、判定は、載せない(だから、紙には、判定の結果を使わない)。
  // 文面は、ここ1か所にまとめてある。
  const PAPER_TEXT = {
    title: { simple: "空き家　相談メモ", detail: "空き家　相談メモ" },   // 画面の紙は1種類(2026-12-03)。題は「空き家　相談メモ」(2026-12-05、北川さん)
    undecided: "相談で確認",
    // 手書き欄(アプリは預からない。面積も手書き)。lines は、書く行の数。
    handwriting: [
      { label: "空き家の住所", lines: 1 },   // 相談する人の住所と取り違えないように(2026-12-05、北川さん)
      // 築年数、土地面積、建物面積は、それぞれ1行(2026-12-05、北川さん。1行に3つ並べる形をやめた)
      { label: "築年数", lines: 1 }, { label: "土地面積", lines: 1 }, { label: "建物面積", lines: 1 },
      // 氏名と電話は、だれのものかを書く。所有者の氏名の欄を足す(市町村の窓口の8つの回答のうち5つが所有者を挙げた。2026-12-05、北川さん)
      // 欄の名前は短く(2026-12-05、北川さん): 相談者氏名、相談者連絡先、所有者氏名、所有者連絡先(連絡先は1行に独立)
      { label: "相談者氏名", lines: 1 }, { label: "相談者連絡先", lines: 1 },
      { label: "所有者との関係", lines: 1 },   // 「困っていること」は、抽象的なので外した(2026-12-03、北川さん)
      { label: "所有者氏名", lines: 1 }, { label: "所有者連絡先", lines: 1 },   // 連絡先は小浜市、あわら市の回答から(2026-12-05、北川さん)
      // 管理の状況(4つの市町村の回答)。見に行く回数を、あいまいな言葉ではなく、数で選ぶ(2026-12-05、北川さん)。画面では聞かず、紙の□に手で付ける
      { label: "管理の状況", choices: ["月に1回以上", "2〜5か月に1回", "半年〜1年に1回", "1年以上行っていない"] },
    ],
    // 基本の2つ(上のものが先)。ほかの文は、答え由来の文と、「窓口で、聞いてみたいこと」で選んだ文。
    // 「まず何から始めればよいですか。」は外した(2026-12-04、北川さん)。文は書き言葉(体言止め)にした(同日)
  // 質問「窓口で、聞いてみたいこと」(複数選択。選ばなくても進める)。最初は、どれも選んでいない(代理の方の文も、ほかと同じ普通の選択肢)。
    // 判定には使わない。選んだ順に、紙の「窓口で相談したいこと」と、画面の「相談で話すこと」に出る。
    // 文は、紙に載せてはいけない形(電話、お金、時刻、日付、判定の語など)に当たらない言い方にしてある。
    consult: {
      label: "窓口で相談したいこと",   // 2026-12-05(北川さん): 「窓口で聞いてみたいこと」から変更
      // 2026-12-05(北川さん): 選択肢を、坂井市の相談受付シートの「相談したいこと」の項目と同じにした(並びも同じ)。「その他」(30字まで書ける)は残す
      options: [
        { value: "sellrent", label: "売買や賃貸について" },
        { value: "registry", label: "相続や登記について" },
        { value: "manage", label: "管理代行について" },
        { value: "demolish", label: "解体について" },
        { value: "reform", label: "リフォームについて" },
        { value: "belongings", label: "家財の処分等について" },
        { value: "law", label: "法律について" },
        { value: "other", label: "その他" },
      ],
      otherBlank: "その他:",   // 「その他」を選んで何も書かなかったとき。紙では、この後ろに手書きの線を引く
    },
    // 質問「いま、困っていることは」(複数選択。選ばなくても進める。2026-12-05、北川さん)。市町村の次に聞き、どうしたいかにつなげる。
    // 判定には使わない。選んだ順に、紙のいちばん上の「困っていること」に載る(何も選ばなければ、欄を出さない)。
    // 選択肢は、北川さんが示した空き家の困りごとの一覧(建物の老朽化、近隣関係、生き物侵入、防犯)。売却、相続、家財、解体、管理の困りごとは、
    // 「窓口で相談したいこと」の選択肢で拾えるので、ここには置かない(同日、北川さん)。紙(paper)は、括弧の例を省いた短い文
    trouble: {
      label: "いま、困っていることは",
      options: [
        { value: "building", label: "建物の傷み(屋根や外壁など)", paper: "建物の傷み" },
        { value: "neighbors", label: "近所への迷惑(草木、害虫、においなど)", paper: "近所への迷惑" },
        { value: "animals", label: "生き物の侵入(ネズミ、ハクビシン、ハチなど)", paper: "生き物の侵入" },
        { value: "security", label: "防犯(放火や不法投棄など)", paper: "防犯" },
        { value: "other", label: "その他" },
      ],
    },
    // 答えによって加える、窓口への質問(derivedAsks が、この順で選ぶ。上のものが先。上限を超えたら、下のものから外れる)
    derivedAsks: {
      unlisted: "この市町村の空き家の相談窓口",
      outside: "家がある市町村の空き家の相談窓口",
      registeredNo: "相続登記(名義変更)の進め方",
      ownersOpen: "相続人の間で方針が決まっていない場合の進め方",
      // 連絡のつかない相続人、遠方、工事の契約の文は、その質問を外したので消した(2026-12-05、北川さん)
    },
    // 登記事項証明書は、土地と建物の2枚(土地の持ち主で、借地かどうかが分かる。2026-12-05、北川さん)
    bring: ["固定資産税の納税通知書", "登記事項証明書(土地と建物)", "図面や間取り図", "家の写真", "相続の書類(戸籍など)", "鍵や地図"],
    // 末尾の一文(この紙は、ご本人の答えをもとにしています。)は外した(2026-12-04、北川さん)
    // 最初の一歩は、1文だけ(2026-12-05、北川さん)。市は「市役所」、町は「町役場」。市町村が分からないときは、家がある市町村の役所
    firstStep: { go: office => `この相談メモを持って${office}に行きましょう`, unknownOffice: "家がある市町村の役所" },
    labels: { municipality: "市町村", "intent": "どうしたいか", registered: "名義の変更(相続登記)", owners: "所有者(相続人)",
      contracted: "工事の契約", inheritance: "相続", structure: "構造",
      type: "建物の種類", bank: "空き家バンクへの登録",
      status: "今の状況", vacant_years: "誰も住まなくなってから", vacant_since: "空き家になった時期" },
    // 選択肢の文を、そのまま使う(市町村は紙に載せない。2026-12-03)。言い換えは、画面の選択肢に合わせた「まだ住んでいて」だけ(2026-12-05)
    values: { status: { soon: "まだ住んでいて、これから空き家になる予定" } },
  };
  // 状況の欄: 先頭の3つは、答えていなくても出す。残りは、答えたものだけ。
  // 工事の契約は、画面で聞かなくなったので、紙からも外した(2026-12-05、北川さん)
  const STATUS_ALWAYS = ["registered", "owners"];
  // 市町村は載せない(住所を手書きするため。1問目は、最初の一歩の窓口に使う。2026-12-03、北川さん)
  // 「相談したいこと」の欄は外し、「いちばん相談したいこと」は、ここに載せる(同日)
  // 誰も住まなくなってからの年数は、基本の質問になった(2026-12-05)ので、意向の次に置く。年数が分かるときは「今の状況」の行は出さない(同じことを2回書かない)
  // 2026-12-05(北川さん): いちばん相談したいこと、建てられた時期、所有者の住まい、連絡のつかない相続人は、質問ごと外した
  // 相続は、名義の変更(相続登記)の前(2026-12-05、北川さん。質問の順と同じ)
  const STATUS_ORDER = ["intent", "vacant_years", "status", "inheritance", "registered", "owners",
    "structure", "type", "bank"];
  const LIMITS = {
    // 窓口で相談したいことは、上限を設けない(2026-12-04、北川さん。選んだ文と答え由来の文は、すべて載せる。紙の字の詰め方で1枚に収める)
    simple: { status: 6, asks: Infinity, bring: 6 },
    detail: { status: 14, asks: Infinity, bring: 6 },
  };
  const isBlank = v => v === undefined || v === null || v === "" || v === UNKNOWN;

  function deskUrl(measures, steps, answers) {
    const mun = answers.municipality;
    if (isBlank(mun) || mun === OUTSIDE) return null;
    if (mun === OTHER) {
      const desk = measures.find(m => m.scope === PREF && m.category === "相談窓口" && m.source_url);
      return desk ? desk.source_url : null;
    }
    const mine = steps.filter(s => s.scope === mun && s.source).sort((a, b) => cmp(a.priority, b.priority) || cmp(a.step_id, b.step_id));
    return mine.length ? mine[0].source : null;
  }

  const officeOf = mun => isBlank(mun) || mun === OTHER || mun === OUTSIDE ? PAPER_TEXT.firstStep.unknownOffice
    : mun + (/町$/.test(mun) ? "役場" : "役所");
  function firstStep(measures, steps, answers) {
    return { title: PAPER_TEXT.firstStep.go(officeOf(answers.municipality)), url: deskUrl(measures, steps, answers) };
  }

  // 答えから作る、窓口への質問。優先順位(上が先): 収録していない市町村、交付決定、契約や工事の開始、名義、所有者。
  // twin: 「窓口で、聞いてみたいこと」に、ほぼ同じ意味の選択肢があるもの(選んだときは、重ねて出さない)
  function derivedAsks(a) {
    const T = PAPER_TEXT.derivedAsks, asks = [];
    if (a.municipality === OTHER) asks.push({ key: "unlisted", text: T.unlisted });
    if (a.municipality === OUTSIDE) asks.push({ key: "unlisted", text: T.outside });
    if (a.registered === "no" && a.inheritance !== "none") asks.push({ key: "registeredNo", text: T.registeredNo, twin: "registry" });
    if (a.owners === "multi_open") asks.push({ text: T.ownersOpen });
    return asks;
  }

  // 質問「窓口で、聞いてみたいこと」。いくつでも選べる(12個の選択肢のどれも、同じ扱い。2026-11-29、北川さん)。
  // 紙には、窓口への質問の上限(LIMITS の asks、7行)まで、選んだ順に載る。入らない分は、画面で一覧にする
  const CONSULT_MAX = PAPER_TEXT.consult.options.length;
  // 結果の「今の状況」のボタンの項目名(紙の項目名と同じ)
  const summaryLabel = id => PAPER_TEXT.labels[id];
  function consultQuestion() {
    const c = PAPER_TEXT.consult;
    return { id: "asks", label: c.label, multi: true, max: CONSULT_MAX, options: c.options.map(o => ({ value: o.value, label: o.label })),
      help: "選んだ項目は、選んだ順に、相談メモに載ります。" };
  }
  // 選んだ文の印(選んだ順)。まだ選んでいない(answers.asks が無い)ときは、空
  function selectedAsks(answers) {
    const known = PAPER_TEXT.consult.options.map(o => o.value);
    if (!Array.isArray(answers.asks)) return [];
    const out = [];
    for (const id of answers.asks) if (known.includes(id) && !out.includes(id)) out.push(id);
    return out;
  }
  // 「その他」で書いた文(30字まで、空白は1つにまとめる)。書いていなければ空
  const asksOtherText = answers => typeof answers.asks_other === "string" ? answers.asks_other.replace(/\s+/g, " ").trim().slice(0, 30) : "";
  function consultText(id, answers) {
    if (id === "other") return asksOtherText(answers || {}) || PAPER_TEXT.consult.otherBlank;
    return PAPER_TEXT.consult.options.find(o => o.value === id).label;
  }

  // 質問「いま、困っていることは」(2026-12-05)
  function troubleQuestion() {
    const c = PAPER_TEXT.trouble;
    return { id: "troubles", label: c.label, multi: true, options: c.options.map(o => ({ value: o.value, label: o.label })), help: "" };
  }
  // 選んだ困りごとの印(選んだ順。知らない値と重なりは除く)
  function selectedTroubles(answers) {
    const known = PAPER_TEXT.trouble.options.map(o => o.value);
    if (!Array.isArray(answers.troubles)) return [];
    const out = [];
    for (const id of answers.troubles) if (known.includes(id) && !out.includes(id)) out.push(id);
    return out;
  }
  // 紙の「困っていること」の文(短い文)。「その他」は書いた文(30字まで)、書いていなければ「その他:」(紙では後ろに手書きの線)
  function paperTroubles(answers) {
    const typed = typeof answers.troubles_other === "string" ? answers.troubles_other.replace(/\s+/g, " ").trim().slice(0, 30) : "";
    return selectedTroubles(answers).map(id => id === "other" ? (typed || PAPER_TEXT.consult.otherBlank)
      : PAPER_TEXT.trouble.options.find(o => o.value === id).paper);
  }

  // 窓口への質問(上限 max。選んだ文は、代理の方の文も含めて、選んだ順)。
  // 順番: 重要な固定の質問(収録していない市町村、交付決定、契約や工事の開始、名義)、選んだ文(選んだ順)、
  // そのほかの答え由来の文(優先順位の順)、基本の文。上限を超えた分は、下のものから外れる。
  const FIXED_KEYS = ["unlisted", "registeredNo"];
  function paperAsks(answers, max) {
    const picked = selectedAsks(answers);
    const list = [];
    const add = t => { if (!list.includes(t)) list.push(t); };
    const derived = derivedAsks(answers).filter(d => !(d.twin && picked.includes(d.twin)));
    derived.filter(d => FIXED_KEYS.includes(d.key)).forEach(d => add(d.text));
    picked.forEach(id => add(consultText(id, answers)));
    derived.forEach(d => add(d.text));
    // いつも載せていた基本の文「契約・工事の前に必要な手続き」は外した(選んでいない文が載るため。2026-12-05、北川さん)
    return list.slice(0, max);
  }

  function japaneseDate(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    return `${y}年${m}月${d}日`;
  }

  const otherText = answers => answers.intent === "other" && typeof answers.intent_other === "string"
    ? answers.intent_other.replace(/\s+/g, " ").trim().slice(0, 30) : "";
  // 紙に載せる年は、半角の4桁だけ(画面で直したもの。ほかの形の文は、紙に載せない)
  // 4桁の年は「2022年ごろから」、「1989-」(プルダウンの最後の「1989年以前」)は「1989年以前から」
  const sinceText = a => typeof a.vacant_since !== "string" ? "" : /^[0-9]{4}$/.test(a.vacant_since) ? `${a.vacant_since}年ごろから`
    : /^[0-9]{4}-$/.test(a.vacant_since) ? `${a.vacant_since.slice(0, 4)}年以前から` : "";
  // 状況の欄: STATUS_ORDER の順。上限を超えるときは、工事の契約の行を必ず残し、残りは順番で上限まで。
  const STATUS_MUST = [];   // 必ず残す行は、今は無い(工事の契約の行を外した。2026-12-05)
  function statusRows(answers, qs, max) {
    const T = PAPER_TEXT;
    const rows = [];
    for (const id of STATUS_ORDER) {
      const q = qs.find(q => q.id === id);
      if (!q) continue;
      const blank = isBlank(answers[id]);
      if (blank && !STATUS_ALWAYS.includes(id)) continue;
      if (id === "status" && answers.status === "vacant" && !isBlank(answers.vacant_years)) continue;
      const own = (T.values[id] || {})[answers[id]];
      // 空き家になった年を答えたときは、幅の代わりに「2022年ごろから」。何年たったかは書かない(途中でまた住んだかもしれないため)
      if (id === "vacant_years" && sinceText(answers)) { rows.push({ id, label: T.labels.vacant_since, value: sinceText(answers) }); continue; }
      const typed = id === "intent" ? otherText(answers) : "";   // 「その他」で書いた文があれば、「その他」の代わりに、その文
      rows.push({ id, label: T.labels[id], value: blank ? T.undecided : typed || own || optionLabel(q, answers[id]) });
    }
    const keep = new Set(rows.filter(r => STATUS_MUST.includes(r.id)).map(r => r.id));
    for (const r of rows) if (keep.size < max) keep.add(r.id);
    return rows.filter(r => keep.has(r.id)).map(r => ({ label: r.label, value: r.value }));
  }

  // 紙: 窓口の人が読むものだけ。「相談したいこと」の欄は外した(2026-12-03、北川さん。意向は「家の状況」の行に載る)。窓口の欄、最初の一歩、制度名、未確認の札、免責の文は、載せない。
  function buildPaper(answers, questions, munQ, measures, steps, today, kind) {
    const T = PAPER_TEXT, limit = LIMITS[kind] || LIMITS.simple;
    return {
      kind: LIMITS[kind] ? kind : "simple", title: T.title[kind] || T.title.simple, date: japaneseDate(today),
      troubles: paperTroubles(answers),   // 困っていること(2026-12-05)。何も選んでいなければ空(紙に欄を出さない)
      status: statusRows(answers, [munQ].concat(questions), limit.status),
      handwriting: T.handwriting.slice(),
      asks: paperAsks(answers, limit.asks),
      bring: T.bring.slice(0, limit.bring),
    };
  }

  const OTHER_ASK_BLANK = PAPER_TEXT.consult.otherBlank;
  const api = { UNKNOWN, OTHER, OUTSIDE, PREF, ALL, LIKELY, CHECK, NO, STALE_DAYS, OTHER_ASK_BLANK,
    matchConditions, evaluateMeasures, evaluateSteps, unmatchedMunicipality, municipalitiesOf,
    municipalityQuestion, evaluateTopics, collectDocuments, isExpired, isStale,
    firstStep, officeOf, deskUrl, windowFor, buildPaper, consultQuestion, selectedAsks, summaryLabel,
    troubleQuestion, selectedTroubles };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.AkiyaEngine = api;
})(typeof self !== "undefined" ? self : this);
