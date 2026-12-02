import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { shouldSort } from '../src/trigger.js';

describe('shouldSort: タブのイベントで自動並べ替えをするか判定する', () => {
  const cases = [
    // Given: newTab 設定 / When: タブが作成された / Then: 並べ替える
    { trigger: 'newTab', event: 'created', changeInfo: undefined, expected: true },
    // Given: newTab 設定 / When: 既存タブで URL が変わった / Then: 画面遷移では動かさない
    { trigger: 'newTab', event: 'updated', changeInfo: { url: 'https://example.com/' }, expected: false },
    // Given: navigate 設定 / When: タブが作成された / Then: 並べ替える
    { trigger: 'navigate', event: 'created', changeInfo: undefined, expected: true },
    // Given: navigate 設定 / When: URL が変わった / Then: 並べ替える
    { trigger: 'navigate', event: 'updated', changeInfo: { url: 'https://example.com/' }, expected: true },
    // Given: navigate 設定 / When: タイトルや読み込み状態だけが変わった / Then: 並べ替えない
    { trigger: 'navigate', event: 'updated', changeInfo: { status: 'complete' }, expected: false },
    // Given: off 設定 / When: タブが作成された / Then: 並べ替えない
    { trigger: 'off', event: 'created', changeInfo: undefined, expected: false },
    // Given: off 設定 / When: URL が変わった / Then: 並べ替えない
    { trigger: 'off', event: 'updated', changeInfo: { url: 'https://example.com/' }, expected: false },
  ];
  for (const { trigger, event, changeInfo, expected } of cases) {
    it(`${trigger} 設定で ${event}${changeInfo ? ` ${JSON.stringify(changeInfo)}` : ''} なら ${expected}`, () => {
      // When: 並べ替えるかを判定する
      const result = shouldSort(trigger, event, changeInfo);

      // Then: 期待どおりの判定になる
      assert.equal(result, expected);
    });
  }
});
