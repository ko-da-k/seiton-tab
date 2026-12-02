/**
 * タブのイベントで自動並べ替えをするか判定する。
 * @param {import('./settings.js').AutoSortTrigger} trigger
 * @param {'created' | 'updated'} event
 * @param {chrome.tabs.OnUpdatedInfo | undefined} changeInfo updated のときの変更内容
 * @returns {boolean}
 */
export function shouldSort(trigger, event, changeInfo) {
  switch (trigger) {
    case 'newTab':
      return event === 'created';
    case 'navigate':
      // onUpdated は title・favicon・読み込み状態の変化でも発火するので、URL の変化だけを拾う
      return event === 'created' || (event === 'updated' && changeInfo?.url !== undefined);
    default:
      return false;
  }
}
