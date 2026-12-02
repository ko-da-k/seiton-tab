import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { normalizeSettings } from '../src/settings.js';

describe('normalizeSettings: 保存された設定を既定値で補い、不正な値を補正する', () => {
  it('空の入力なら既定値を返す', () => {
    // Given: まだ何も保存されていない（chrome.storage.sync.get の結果が空）
    const raw = {};

    // When: 設定を正規化する
    const result = normalizeSettings(raw);

    // Then: すべて既定値になる
    assert.deepEqual(result, {
      priorityHosts: [],
      autoSortTrigger: 'newTab',
    });
  });

  it('以前のバージョンで保存した定期実行の設定は捨てる', () => {
    // Given: 定期実行を廃止する前に保存された設定
    const raw = { priorityHosts: ['github.com'], periodicEnabled: false, periodicIntervalMinutes: 10 };

    // When: 設定を正規化する
    const result = normalizeSettings(raw);

    // Then: 定期実行のキーは含まれない
    assert.deepEqual(result, { priorityHosts: ['github.com'], autoSortTrigger: 'newTab' });
  });

  const priorityHostsCases = [
    // Given: 前後に空白があるパターン / When: 正規化する / Then: 空白を除く
    { name: '前後の空白を除く', input: ['  github.com  '], expected: ['github.com'] },
    // Given: 大文字を含むパターン（ホスト名は大文字小文字を区別しない）
    { name: '小文字にする', input: ['GitHub.com'], expected: ['github.com'] },
    // Given: テキストエリアの空行に由来する空文字
    { name: '空行を除く', input: ['scrapbox.io', '', '   ', 'github.com'], expected: ['scrapbox.io', 'github.com'] },
    // Given: www. 付きのパターン（hostKey が www. を外すので、そのままでは一致しない）
    { name: '先頭の www. を除く', input: ['www.github.com'], expected: ['github.com'] },
    // Given: パス付きのパターン（URL のパスは大文字小文字を区別する）/ Then: ホスト名だけ小文字にする
    { name: 'パスの大文字小文字は保つ', input: ['GitHub.com/Ko-da-k'], expected: ['github.com/Ko-da-k'] },
    // Given: 末尾に / が付いたパターン（/ko-da-k/ のままだと /ko-da-k に一致しない）
    { name: '末尾の / を除く', input: ['github.com/ko-da-k/', 'scrapbox.io/'], expected: ['github.com/ko-da-k', 'scrapbox.io'] },
    // Given: www. 付きのパス付きパターン
    { name: 'パス付きでも先頭の www. を除く', input: ['www.github.com/ko-da-k'], expected: ['github.com/ko-da-k'] },
    // Given: アドレスバーからコピーした URL
    { name: 'スキームを除く', input: ['https://github.com/ko-da-k', 'http://hatenablog.com'], expected: ['github.com/ko-da-k', 'hatenablog.com'] },
    // Given: 文字列以外が混ざった配列
    { name: '文字列以外を除く', input: ['github.com', 1, null], expected: ['github.com'] },
    // Given: 配列でない値
    { name: '配列でなければ空配列', input: 'github.com', expected: [] },
  ];
  for (const { name, input, expected } of priorityHostsCases) {
    it(`priorityHosts: ${name}`, () => {
      // When: 設定を正規化する
      const result = normalizeSettings({ priorityHosts: input });

      // Then: 正規化されたパターンの配列になる
      assert.deepEqual(result.priorityHosts, expected);
    });
  }

  const triggerCases = [
    // Given: 3 択のいずれか / When: 正規化する / Then: そのまま使う
    { input: 'newTab', expected: 'newTab' },
    { input: 'navigate', expected: 'navigate' },
    { input: 'off', expected: 'off' },
    // Given: 3 択以外の文字列 / Then: 既定値の newTab にする
    { input: 'onCreated', expected: 'newTab' },
    // Given: 文字列でない値（旧設計の autoSort: boolean の名残など）
    { input: true, expected: 'newTab' },
  ];
  for (const { input, expected } of triggerCases) {
    it(`autoSortTrigger: ${JSON.stringify(input)} は ${expected} になる`, () => {
      // When: 設定を正規化する
      const result = normalizeSettings({ autoSortTrigger: input });

      // Then: 3 択のいずれかになる
      assert.equal(result.autoSortTrigger, expected);
    });
  }
});
