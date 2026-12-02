// Service Worker。並べ替えのロジックは sort.js などの純粋関数に任せ、ここでは Chrome API とのつなぎ込みだけを行う。
// MV3 の Service Worker は不定期に停止・再起動されるので、リスナーはトップレベルで同期的に登録し、
// 設定はイベントのたびに storage から読み直す。

import { computeOrder, isSortBlocked, planMoves } from './sort.js';
import { normalizeSettings } from './settings.js';
import { shouldSort } from './trigger.js';

// セッション復元などで onCreated が大量に発火しても、並べ替えを 1 回にまとめるための待ち時間
const DEBOUNCE_MS = 500;
// ユーザーがタブをドラッグ中は tabs.move が失敗するので、少し待ってからやり直す
const RETRY_MS = 1000;
// 恒常的なエラーで再試行が延々と続かないようにする上限
const MAX_RETRIES = 3;
// 廃止した定期実行の設定キー。以前のバージョンで保存されたものを掃除する
const LEGACY_KEYS = ['periodicEnabled', 'periodicIntervalMinutes'];

async function loadSettings() {
  return normalizeSettings(await chrome.storage.sync.get(null));
}

// ---------------------------------------------------------------------------
// 並べ替えの本体
// ---------------------------------------------------------------------------

/**
 * ひとつのウィンドウのタブを並べ替える。
 * 1. tabGroups.move でグループを丸ごと先頭へ寄せる（グループを崩さずに動かせる唯一の方法）
 * 2. tabs.move で各タブを目標の位置へ動かす
 * 3. 2 の途中でグループの所属が変わったタブがあれば、元のグループに戻す
 */
async function sortWindow(windowId) {
  const { priorityHosts } = await loadSettings();

  const before = await chrome.tabs.query({ windowId });
  // 分割ビューの作成途中は見送る。作成が終わった後は、次の新規タブ作成かアイコンのクリックで並べ替える
  if (isSortBlocked(before)) return;
  const originalGroupOf = new Map(before.map((tab) => [tab.id, tab.groupId]));

  await moveGroupsToFront(before, computeOrder(before, priorityHosts).groupOrder);

  const afterGroupMove = await chrome.tabs.query({ windowId });
  const { tabIds } = computeOrder(afterGroupMove, priorityHosts);
  for (const { tabIds: moving, index } of planMoves(afterGroupMove, tabIds)) {
    await chrome.tabs.move(moving, { index });
  }

  await restoreGroups(windowId, originalGroupOf);
}

/** グループを groupOrder の順に、ピン留めタブの直後から並べる。すでにその位置にあるグループは動かさない。 */
async function moveGroupsToFront(tabs, groupOrder) {
  let index = tabs.filter((tab) => tab.pinned).length;
  for (const groupId of groupOrder) {
    const groupTabs = tabs.filter((tab) => tab.groupId === groupId);
    const firstIndex = Math.min(...groupTabs.map((tab) => tab.index));
    if (firstIndex !== index) {
      await chrome.tabGroups.move(groupId, { index });
      // 以降のグループの位置判定のため、手元の tabs も最新にする
      tabs = await chrome.tabs.query({ windowId: groupTabs[0].windowId });
    }
    index += groupTabs.length;
  }
}

/**
 * tabs.move でタブをグループの範囲外へ動かすとグループから外れることがあるので、元の所属に戻す。
 * グループは 1 タブずつしか動かさず、全タブが同時に外れることはないため groupId は失われない。
 */
async function restoreGroups(windowId, originalGroupOf) {
  const tabs = await chrome.tabs.query({ windowId });
  const strayed = tabs.filter(
    (tab) => originalGroupOf.has(tab.id) && originalGroupOf.get(tab.id) !== tab.groupId,
  );
  if (strayed.length === 0) return;

  const ungroup = strayed.filter((tab) => originalGroupOf.get(tab.id) === chrome.tabGroups.TAB_GROUP_ID_NONE);
  if (ungroup.length > 0) await chrome.tabs.ungroup(ungroup.map((tab) => tab.id));

  const regroup = Map.groupBy(
    strayed.filter((tab) => originalGroupOf.get(tab.id) !== chrome.tabGroups.TAB_GROUP_ID_NONE),
    (tab) => originalGroupOf.get(tab.id),
  );
  for (const [groupId, groupTabs] of regroup) {
    await chrome.tabs.group({ groupId, tabIds: groupTabs.map((tab) => tab.id) });
  }
}

// ---------------------------------------------------------------------------
// 実行のスケジューリング（デバウンスと直列化）
// ---------------------------------------------------------------------------

/** windowId → デバウンス中のタイマー */
const timers = new Map();
/** 並べ替え中のウィンドウ。値は「実行中に再要求が来たか」 */
const running = new Map();
/** windowId → 連続して失敗した回数 */
const failures = new Map();

/** 少し待ってから並べ替える。待っている間に再度呼ばれたら待ち直す。 */
function requestSort(windowId, delay = DEBOUNCE_MS) {
  clearTimeout(timers.get(windowId));
  timers.set(
    windowId,
    setTimeout(() => {
      timers.delete(windowId);
      runSort(windowId);
    }, delay),
  );
}

/** 同じウィンドウの並べ替えが同時に走らないようにする。実行中に要求が来たら、終わってからもう 1 回だけ実行する。 */
async function runSort(windowId) {
  if (running.has(windowId)) {
    running.set(windowId, true);
    return;
  }
  running.set(windowId, false);
  try {
    await sortWindow(windowId);
    failures.delete(windowId);
  } catch (error) {
    handleFailure(windowId, error);
  } finally {
    const requestedAgain = running.get(windowId);
    running.delete(windowId);
    if (requestedAgain) requestSort(windowId);
  }
}

/** ドラッグ中などで編集できないときは、少し待ってからやり直す。 */
function handleFailure(windowId, error) {
  if (isWindowGone(error)) {
    failures.delete(windowId);
    return;
  }
  const count = (failures.get(windowId) ?? 0) + 1;
  if (count > MAX_RETRIES) {
    failures.delete(windowId);
    console.error('[seiton-tab] 並べ替えに失敗しました', error);
    return;
  }
  failures.set(windowId, count);
  console.warn(`[seiton-tab] 並べ替えに失敗したので再試行します (${count}/${MAX_RETRIES})`, error);
  requestSort(windowId, RETRY_MS);
}

function isWindowGone(error) {
  return /No (window|tab) with id/i.test(String(error?.message));
}

// ---------------------------------------------------------------------------
// イベントリスナー（トップレベルで同期的に登録する）
// ---------------------------------------------------------------------------

chrome.runtime.onInstalled.addListener(() => chrome.storage.sync.remove(LEGACY_KEYS));

// ツールバーのアイコンをクリックしたら、そのウィンドウをすぐに並べ替える
chrome.action.onClicked.addListener((tab) => {
  runSort(tab.windowId);
});

chrome.tabs.onCreated.addListener(async (tab) => {
  const { autoSortTrigger } = await loadSettings();
  if (shouldSort(autoSortTrigger, 'created')) requestSort(tab.windowId);
});

chrome.tabs.onUpdated.addListener(async (_tabId, changeInfo, tab) => {
  // URL の変化以外（title や読み込み状態）はどの設定でも並べ替えないので、storage を読まずに抜ける
  if (changeInfo.url === undefined) return;
  const { autoSortTrigger } = await loadSettings();
  if (shouldSort(autoSortTrigger, 'updated', changeInfo)) requestSort(tab.windowId);
});
