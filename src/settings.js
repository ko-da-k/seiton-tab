/**
 * @typedef {'newTab' | 'navigate' | 'off'} AutoSortTrigger
 * priorityHosts は「ホスト名[/パス]」のパターンも持つが、保存済みの設定を読めなくしないためにキー名は据え置いている。
 * @typedef {{
 *   priorityHosts: string[],
 *   autoSortTrigger: AutoSortTrigger,
 * }} Settings
 */

/** @type {Settings} */
export const DEFAULT_SETTINGS = Object.freeze({
  priorityHosts: [],
  autoSortTrigger: 'newTab',
});

/**
 * 保存された設定を既定値で補い、不正な値を補正する。
 * @param {Record<string, unknown>} raw chrome.storage.sync.get の結果
 * @returns {Settings}
 */
export function normalizeSettings(raw) {
  return {
    priorityHosts: normalizePriorityHosts(raw.priorityHosts),
    autoSortTrigger: AUTO_SORT_TRIGGERS.includes(raw.autoSortTrigger)
      ? raw.autoSortTrigger
      : DEFAULT_SETTINGS.autoSortTrigger,
  };
}

/** @type {readonly AutoSortTrigger[]} */
export const AUTO_SORT_TRIGGERS = Object.freeze(['newTab', 'navigate', 'off']);

/** 設定画面の入力ゆれを吸収し、priorityRank でそのまま比較できる「ホスト名[/パス]」の形にそろえる。 */
function normalizePriorityHosts(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((pattern) => typeof pattern === 'string')
    .map(normalizePattern)
    .filter((pattern) => pattern !== '');
}

function normalizePattern(raw) {
  // アドレスバーからコピーした URL も受け付ける
  const pattern = raw.trim().replace(/^https?:\/\//i, '');
  const slash = pattern.indexOf('/');
  const host = slash === -1 ? pattern : pattern.slice(0, slash);
  // 末尾の / を残すと、パスの区切り単位の前方一致で /ko-da-k が /ko-da-k/ に一致しなくなる
  const path = slash === -1 ? '' : pattern.slice(slash).replace(/\/+$/, '');
  // ホスト名は大文字小文字を区別しないが、パスは区別するので小文字にするのはホスト名だけ。
  // hostKey と同じく www. を外しておかないと、www. 付きで書いたパターンが永遠に一致しない
  return host.toLowerCase().replace(/^www\./, '') + path;
}
