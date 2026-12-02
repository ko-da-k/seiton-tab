// chrome.tabGroups.TAB_GROUP_ID_NONE と同じ値。node --test から chrome を参照せずに使えるよう定数で持つ
const TAB_GROUP_ID_NONE = -1;
// chrome.tabs.SPLIT_VIEW_ID_NONE と同じ値
const SPLIT_VIEW_ID_NONE = -1;
// 分割ビューを作ったときに開く「タブを選択」画面の URL（Chrome 158 で確認）。
// この画面が開いている間にタブを動かすと分割ビューの作成が壊れる。Chrome の内部ページなので、将来変わる可能性がある
const SPLIT_PICKER_URL_PREFIX = 'chrome://tab-search.top-chrome/split_new_tab_page';

/**
 * タブからソートに使うホスト名を取り出す。
 * http(s) 以外のページ（新規タブ、chrome://、拡張機能ページなど）は null を返し、末尾に回す。
 * @param {{ url?: string, pendingUrl?: string }} tab
 * @returns {string | null}
 */
export function hostKey(tab) {
  return hostOf(parseHttpUrl(tabUrl(tab)));
}

/** パース済みの URL からホスト名を取り出す。URL パーサが小文字化済みなので www. を外すだけでよい。 */
function hostOf(parsed) {
  return parsed ? parsed.hostname.replace(/^www\./, '') : null;
}

/** 作成直後のタブは url が空で pendingUrl だけを持つので、そちらにフォールバックする。 */
function tabUrl(tab) {
  return tab.url || tab.pendingUrl;
}

/** http(s) の URL ならパース結果を、それ以外は null を返す。 */
function parseHttpUrl(url) {
  if (!url || !URL.canParse(url)) return null;
  const parsed = new URL(url);
  return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed : null;
}

/**
 * タブが優先パターンの何番目に一致するかを返す。一致しなければ Infinity。上の行（小さい index）ほど優先する。
 * パターンは「ホスト名[/パス]」の形で、次の両方を満たせば一致とみなす。
 * - ホスト名: ラベル単位の後方一致（github.com は gist.github.com に一致し、notgithub.com には一致しない）
 * - パス: 区切り単位の前方一致（/ko-da-k は /ko-da-k/repo に一致し、/ko-da-k-other には一致しない）
 * @param {string | null} host hostKey の結果
 * @param {string} path URL の pathname
 * @param {string[]} patterns normalizeSettings で正規化済みのパターン
 * @returns {number}
 */
export function priorityRank(host, path, patterns) {
  if (host === null) return Infinity;
  const index = patterns.findIndex((pattern) => {
    const [patternHost, patternPath] = splitPattern(pattern);
    return matchesHost(host, patternHost) && matchesPath(path, patternPath);
  });
  return index === -1 ? Infinity : index;
}

/** "github.com/ko-da-k" → ["github.com", "/ko-da-k"]。パスがなければ "" を返す。 */
function splitPattern(pattern) {
  const slash = pattern.indexOf('/');
  return slash === -1 ? [pattern, ''] : [pattern.slice(0, slash), pattern.slice(slash)];
}

function matchesHost(host, patternHost) {
  return host === patternHost || host.endsWith(`.${patternHost}`);
}

function matchesPath(path, patternPath) {
  return patternPath === '' || path === patternPath || path.startsWith(`${patternPath}/`);
}

/**
 * ウィンドウ内のタブの目標の並びを求める。
 * @param {chrome.tabs.Tab[]} tabs ひとつのウィンドウのタブ
 * @param {string[]} priorityHosts
 * @returns {{ groupOrder: number[], tabIds: number[] }}
 */
export function computeOrder(tabs, priorityHosts) {
  // 安定ソートで「元の順序」を保つため、まず現在の位置順に並べておく
  const ordered = byIndex(tabs);
  const pinned = ordered.filter((tab) => tab.pinned);
  const unpinned = ordered.filter((tab) => !tab.pinned);

  // Map は挿入順を保つので、グループが現在の並びで最初に現れた順がそのままグループの順序になる
  const groups = new Map();
  const ungrouped = [];
  for (const tab of unpinned) {
    if (tab.groupId === TAB_GROUP_ID_NONE) {
      ungrouped.push(tab);
    } else {
      if (!groups.has(tab.groupId)) groups.set(tab.groupId, []);
      groups.get(tab.groupId).push(tab);
    }
  }

  const sorted = [
    ...pinned,
    ...[...groups.values()].flatMap((groupTabs) => sortTabs(groupTabs, priorityHosts)),
    ...sortTabs(ungrouped, priorityHosts),
  ];
  return { groupOrder: [...groups.keys()], tabIds: sorted.map((tab) => tab.id) };
}

/**
 * タブの配列をソートキー順に並べた新しい配列を返す。
 * 分割ビューのタブは tabs.move で動かすと分割が解除される（Chrome 158 で確認）ので、planMoves では動かさない。
 * そのため分割ビューどうしの前後関係は今のまま変えられず、次のように 2 つの列をマージして並べる。
 * - 通常のタブ: キー順にソートした列
 * - 分割ビュー: 左右 2 タブを 1 単位とし、今の順序のままの列。キーは左タブ（先に並んでいるタブ）のもの
 */
function sortTabs(tabs, priorityHosts) {
  const keyed = buildUnits(tabs).map((unit) => ({ unit, key: sortKey(unit[0], priorityHosts) }));
  const splits = keyed.filter(({ unit }) => isSplit(unit[0]));
  const singles = keyed.filter(({ unit }) => !isSplit(unit[0]));
  singles.sort((a, b) => compareKeys(a.key, b.key));

  // マージソートの統合手順。キーが同じなら分割ビューを先にする（動かせない側を前に置くと移動が減る）
  const merged = [];
  while (splits.length > 0 && singles.length > 0) {
    merged.push(compareKeys(singles[0].key, splits[0].key) < 0 ? singles.shift() : splits.shift());
  }
  merged.push(...splits, ...singles);
  return merged.flatMap(({ unit }) => unit);
}

/** 分割ビューに入っているタブか。古い Chrome では splitViewId が undefined なので「分割なし」と扱う。 */
function isSplit(tab) {
  return (tab.splitViewId ?? SPLIT_VIEW_ID_NONE) !== SPLIT_VIEW_ID_NONE;
}

/** 位置順に並んだタブを、分割ビューごとにまとめる。分割していないタブは 1 タブで 1 単位。 */
function buildUnits(tabs) {
  const units = [];
  const bySplitView = new Map();
  for (const tab of tabs) {
    if (!isSplit(tab)) {
      units.push([tab]);
    } else if (bySplitView.has(tab.splitViewId)) {
      bySplitView.get(tab.splitViewId).push(tab);
    } else {
      const unit = [tab];
      bySplitView.set(tab.splitViewId, unit);
      units.push(unit);
    }
  }
  return units;
}

/** 比較に使う値を先に計算しておき、比較のたびに URL をパースしないようにする。 */
function sortKey(tab, priorityHosts) {
  const parsed = parseHttpUrl(tabUrl(tab));
  const host = hostOf(parsed);
  // クエリパラメータとフラグメントは考慮しない要件なので pathname だけを使う
  const path = parsed?.pathname ?? '';
  // http(s) 以外は末尾にまとめる。null を < で比較すると常に false になり順序が壊れるので、
  // 0/1 のフラグを先頭のキーにして、host を比較する前に決着させる
  const isOther = host === null ? 1 : 0;
  return [isOther, priorityRank(host, path, priorityHosts), host ?? '', path];
}

/** 現在の位置順に並べた新しい配列を返す（chrome.tabs.query の結果の順序には依存しない）。 */
function byIndex(tabs) {
  return [...tabs].sort((a, b) => a.index - b.index);
}

/** キーの配列を先頭から順に比較する。 */
function compareKeys(a, b) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] < b[i]) return -1;
    if (a[i] > b[i]) return 1;
  }
  return 0;
}

/**
 * 現在の並びを目標の並びにするために chrome.tabs.move へ渡す引数の列を求める。
 * index は Chrome の tabs.move と同じく「移動後にそのタブが来る位置」を表す。
 *
 * tabs.move の呼び出しは 1 回ごとにタブバーが再描画されるので、回数を最小にする。
 * 1. 今の並びのうち、目標と同じ順序に並んでいる最長の部分列（LIS）を「動かさないタブ」にする。
 *    分割ビューのタブは動かすと分割が解除されるので、必ず「動かさないタブ」に含める。
 * 2. 残りのタブを目標の並び順に 1 つずつ「目標で 1 つ前に来るタブの直後」へ動かす。
 * @param {chrome.tabs.Tab[]} tabs ひとつのウィンドウのタブ
 * @param {number[]} desiredTabIds computeOrder が返した目標の並び
 * @returns {{ tabIds: number[], index: number }[]}
 */
export function planMoves(tabs, desiredTabIds) {
  const ordered = byIndex(tabs);
  const current = ordered.map((tab) => tab.id);
  const stationary = stationaryTabIds(ordered, desiredTabIds);

  const moves = [];
  for (let k = 0; k < desiredTabIds.length; k++) {
    const tabId = desiredTabIds[k];
    if (stationary.has(tabId)) continue;

    const from = current.indexOf(tabId);
    // 目標で 1 つ前に来るタブの直後。先頭のタブなら 0
    const after = k === 0 ? 0 : current.indexOf(desiredTabIds[k - 1]) + 1;
    if (from === after) continue;

    current.splice(from, 1);
    // 右へ動かす場合は、取り除いた分だけ移動先が 1 つ左にずれる
    const to = from < after ? after - 1 : after;
    current.splice(to, 0, tabId);
    moves.push({ tabIds: [tabId], index: to });
  }
  return moves;
}

/**
 * 動かさないタブの集合を求める。今の並びのうち、目標での位置が増加していく最長の部分列で、
 * 分割ビューのタブをすべて含むもの。分割ビューどうしの順序は computeOrder が今のまま保つので、必ず存在する。
 *
 * 「分割ビューのタブを何個含むか」を第 1 の基準、「長さ」を第 2 の基準として最大化する O(n²) の動的計画法。
 * タブ数はたかだか数百なので、O(n log n) の解法より読みやすさを優先した。
 */
function stationaryTabIds(ordered, desiredTabIds) {
  const position = new Map(desiredTabIds.map((id, i) => [id, i]));
  const items = ordered.map((tab) => ({ id: tab.id, position: position.get(tab.id), required: isSplit(tab) ? 1 : 0 }));

  // best[i]: items[i] で終わる部分列の [分割ビューのタブ数, 長さ]。prev[i]: その部分列で 1 つ前の要素
  const best = items.map((item) => [item.required, 1]);
  const prev = items.map(() => -1);
  for (let i = 0; i < items.length; i++) {
    for (let j = 0; j < i; j++) {
      if (items[j].position >= items[i].position) continue;
      const candidate = [best[j][0] + items[i].required, best[j][1] + 1];
      if (compareKeys(candidate, best[i]) > 0) {
        best[i] = candidate;
        prev[i] = j;
      }
    }
  }

  let end = -1;
  for (let i = 0; i < items.length; i++) {
    if (end === -1 || compareKeys(best[i], best[end]) > 0) end = i;
  }
  const stationary = new Set();
  for (let i = end; i !== -1; i = prev[i]) stationary.add(items[i].id);
  return stationary;
}

/**
 * ウィンドウを今並べ替えてはいけないか判定する。
 * 分割ビューの作成途中（タブを選択する画面が開いている間）は、タブを動かすと作成が壊れるので並べ替えない。
 * @param {chrome.tabs.Tab[]} tabs ひとつのウィンドウのタブ
 * @returns {boolean}
 */
export function isSortBlocked(tabs) {
  // 作成直後は url が空で pendingUrl にだけ URL が入っているので、tabUrl で両方を見る
  return tabs.some((tab) => tabUrl(tab)?.startsWith(SPLIT_PICKER_URL_PREFIX) ?? false);
}
