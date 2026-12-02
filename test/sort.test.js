import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { computeOrder, hostKey, isSortBlocked, planMoves, priorityRank } from '../src/sort.js';

/**
 * テスト用に chrome.tabs.Tab の必要な部分だけを持つオブジェクトを作る。
 * index は配列での位置から振り直すので、ここでは指定しない。
 */
function makeTab(id, url, extra = {}) {
  return { id, url, pinned: false, groupId: -1, ...extra };
}

/** 配列の順番どおりに index を振る（chrome.tabs.query の結果と同じ形にする）。 */
function withIndex(tabs) {
  return tabs.map((tab, index) => ({ ...tab, index }));
}

describe('hostKey: タブからソートに使うホスト名を取り出す', () => {
  it('クエリパラメータとフラグメントを無視してホスト名を返す', () => {
    // Given: クエリとフラグメント付きの URL を持つタブ
    const tab = { url: 'https://example.com/path?q=1#section' };

    // When: ホスト名を取り出す
    const result = hostKey(tab);

    // Then: ホスト名だけが返る
    assert.equal(result, 'example.com');
  });

  it('先頭の www. を取り除く', () => {
    // Given: www. 付きのホスト名を持つタブ
    const tab = { url: 'https://www.GitHub.com/ko-da-k' };

    // When: ホスト名を取り出す
    const result = hostKey(tab);

    // Then: www. が除かれ小文字になる
    assert.equal(result, 'github.com');
  });

  const nullCases = [
    // Given: Chrome の新規タブページ / When: ホスト名を取り出す
    { name: 'chrome:// の URL', tab: { url: 'chrome://newtab/' } },
    // Given: 拡張機能のページ
    { name: 'chrome-extension:// の URL', tab: { url: 'chrome-extension://abc/options.html' } },
    // Given: URL が空のタブ（作成直後）
    { name: '空文字の URL', tab: { url: '' } },
    // Given: url プロパティそのものがない（tabs 権限がない場合など）
    { name: 'url プロパティなし', tab: {} },
    // Given: パースできない文字列
    { name: '不正な URL', tab: { url: 'not a url' } },
  ];
  for (const { name, tab } of nullCases) {
    it(`${name} は null を返す`, () => {
      // When: ホスト名を取り出す
      const result = hostKey(tab);

      // Then: ソート対象外を表す null が返る
      assert.equal(result, null);
    });
  }

  it('url が空なら pendingUrl のホスト名を返す', () => {
    // Given: リンクから開かれた直後で、まだ読み込みが確定していないタブ
    const tab = { url: '', pendingUrl: 'https://scrapbox.io/project/page' };

    // When: ホスト名を取り出す
    const result = hostKey(tab);

    // Then: pendingUrl のホスト名が返る
    assert.equal(result, 'scrapbox.io');
  });
});

describe('priorityRank: 優先パターンの何番目に一致するかを返す', () => {
  const priorityHosts = ['scrapbox.io', 'github.com', 'cloud.google.com'];

  it('完全に一致したパターンの index を返す', () => {
    // Given: 2 番目のパターンと同じホスト名
    const host = 'github.com';

    // When: 優先順位を求める
    const result = priorityRank(host, '/', priorityHosts);

    // Then: パターンの index が返る
    assert.equal(result, 1);
  });

  it('サブドメインにも後方一致する', () => {
    // Given: 3 番目のパターン cloud.google.com のサブドメイン
    const host = 'console.cloud.google.com';

    // When: 優先順位を求める
    const result = priorityRank(host, '/', priorityHosts);

    // Then: 3 番目のパターンの index が返る
    assert.equal(result, 2);
  });

  it('ラベルの途中からの後方一致には一致しない', () => {
    // Given: 文字列としては github.com で終わるが別ドメインのホスト名
    const host = 'notgithub.com';

    // When: 優先順位を求める
    const result = priorityRank(host, '/', priorityHosts);

    // Then: どのパターンにも一致しない
    assert.equal(result, Infinity);
  });

  const noMatchCases = [
    // Given: どのパターンとも関係のないホスト名
    { name: '一致しないホスト名', host: 'example.com' },
    // Given: http(s) 以外のページを表す null
    { name: 'null ホスト', host: null },
  ];
  for (const { name, host } of noMatchCases) {
    it(`${name} は Infinity を返す`, () => {
      // When: 優先順位を求める
      const result = priorityRank(host, '/', priorityHosts);

      // Then: 優先ホストのどれよりも後ろになる
      assert.equal(result, Infinity);
    });
  }

  describe('パスを含むパターン', () => {
    const patterns = [
      'scrapbox.io/ko-da-k',
      'scrapbox.io',
      'gist.github.com',
      'github.com/ko-da-k',
      'github.com',
      'hatenablog.com',
    ];

    const cases = [
      // Given: パスがパターンのパスで始まるタブ / When: 優先順位を求める / Then: パス付きの行に一致する
      { name: 'パスが前方一致すればパス付きの行に一致する', host: 'scrapbox.io', path: '/ko-da-k/page', expected: 0 },
      // Given: パスがパターンのパスと完全に同じ
      { name: 'パスが完全に一致しても一致する', host: 'scrapbox.io', path: '/ko-da-k', expected: 0 },
      // Given: 同じホストの別プロジェクト / Then: ホストだけの行に一致する
      { name: 'パスが違えばホストだけの行に一致する', host: 'scrapbox.io', path: '/other/page', expected: 1 },
      // Given: 区切り（/）の途中までしか一致しないパス / Then: ko-da-k-other は ko-da-k とみなさない
      { name: 'パスの区切りの途中までの前方一致には一致しない', host: 'scrapbox.io', path: '/ko-da-k-other', expected: 1 },
      // Given: github.com/ko-da-k のパスを持つ gist.github.com / Then: 先に書かれた gist.github.com が勝つ
      { name: '複数の行に一致するときは上の行を採用する', host: 'gist.github.com', path: '/ko-da-k/abc', expected: 2 },
      // Given: github.com 上の自分のリポジトリ
      { name: 'パス付きの行はサブドメインなしのホストにも一致する', host: 'github.com', path: '/ko-da-k/seiton-tab', expected: 3 },
      // Given: github.com 上の他人のリポジトリ
      { name: 'パスが一致しなければ次の行に進む', host: 'github.com', path: '/GoogleChrome/chrome-types', expected: 4 },
      // Given: パスの大文字小文字だけが異なる（URL のパスは大文字小文字を区別する）
      { name: 'パスの大文字小文字は区別する', host: 'github.com', path: '/KO-DA-K/repo', expected: 4 },
      // Given: サブドメインを持つブログ
      { name: 'パスなしの行はこれまでどおりサブドメインにも一致する', host: 'ko-da-k.hatenablog.com', path: '/entry/1', expected: 5 },
    ];
    for (const { name, host, path, expected } of cases) {
      it(name, () => {
        // When: 優先順位を求める
        const result = priorityRank(host, path, patterns);

        // Then: 一致した行の index が返る
        assert.equal(result, expected);
      });
    }
  });
});

describe('computeOrder: ウィンドウ内のタブの目標の並びを求める', () => {
  it('グループ外のタブをホスト名のアルファベット順に並べる', () => {
    // Given: ホスト名がばらばらに並んだグループ外のタブ
    const tabs = withIndex([
      makeTab(1, 'https://zenn.dev/a'),
      makeTab(2, 'https://example.com/?q=1'),
      makeTab(3, 'https://github.com/ko-da-k'),
    ]);

    // When: 目標の並びを求める
    const result = computeOrder(tabs, []);

    // Then: ホスト名のアルファベット順になる
    assert.deepEqual(result.tabIds, [2, 3, 1]);
  });

  it('優先ホストはアルファベット順より前に、指定した順で並ぶ', () => {
    // Given: 優先ホストとそれ以外が混ざったタブ
    const tabs = withIndex([
      makeTab(1, 'https://example.com/'),
      makeTab(2, 'https://console.cloud.google.com/home'),
      makeTab(3, 'https://github.com/ko-da-k'),
      makeTab(4, 'https://scrapbox.io/project'),
    ]);
    const priorityHosts = ['scrapbox.io', 'github.com', 'cloud.google.com'];

    // When: 目標の並びを求める
    const result = computeOrder(tabs, priorityHosts);

    // Then: scrapbox → github → cloud.google → その他 の順になる
    assert.deepEqual(result.tabIds, [4, 3, 2, 1]);
  });

  it('同じホスト名どうしはパス順に並べ、パスも同じなら元の順序を保つ', () => {
    // Given: 同じホスト名でパスが異なるタブと、クエリだけが異なるタブ
    const tabs = withIndex([
      makeTab(1, 'https://github.com/zzz'),
      makeTab(2, 'https://github.com/aaa?tab=2'),
      makeTab(3, 'https://github.com/aaa?tab=1'),
    ]);

    // When: 目標の並びを求める
    const result = computeOrder(tabs, []);

    // Then: パス順になり、パスが同じ 2 と 3 は元の順序のまま
    assert.deepEqual(result.tabIds, [2, 3, 1]);
  });

  it('http(s) 以外のタブ（新規タブなど）は末尾に置き、元の順序を保つ', () => {
    // Given: 先頭に新規タブと chrome:// のページがあるウィンドウ
    const tabs = withIndex([
      makeTab(1, 'chrome://newtab/'),
      makeTab(2, 'chrome://settings/'),
      makeTab(3, 'https://zenn.dev/'),
    ]);

    // When: 目標の並びを求める
    const result = computeOrder(tabs, []);

    // Then: http(s) のタブが先頭、それ以外は元の順序で後ろに並ぶ
    assert.deepEqual(result.tabIds, [3, 1, 2]);
  });

  it('ピン留めタブはソートせず、元の順序のまま先頭に残す', () => {
    // Given: アルファベット順ではない順でピン留めされたタブと、通常のタブ
    const tabs = withIndex([
      makeTab(1, 'https://zenn.dev/', { pinned: true }),
      makeTab(2, 'https://example.com/', { pinned: true }),
      makeTab(3, 'https://github.com/'),
      makeTab(4, 'https://aaa.example.org/'),
    ]);

    // When: 目標の並びを求める
    const result = computeOrder(tabs, []);

    // Then: ピン留めの 1, 2 はそのままで、その後ろだけがソートされる
    assert.deepEqual(result.tabIds, [1, 2, 4, 3]);
  });

  it('タブグループを先頭に集め、グループどうしは現在の並び順を保つ', () => {
    // Given: グループ外のタブの後ろに、ID が大きい順でグループ 20 → 10 が並んでいる
    const tabs = withIndex([
      makeTab(1, 'https://aaa.example.com/'),
      makeTab(2, 'https://example.com/', { groupId: 20 }),
      makeTab(3, 'https://example.net/', { groupId: 10 }),
    ]);

    // When: 目標の並びを求める
    const result = computeOrder(tabs, []);

    // Then: グループ 20 → 10 の順（ID 順ではなく現在の並び順）で先頭に来て、グループ外のタブが最後になる
    assert.deepEqual(result.groupOrder, [20, 10]);
    assert.deepEqual(result.tabIds, [2, 3, 1]);
  });

  it('グループ内のタブもソートし、グループをまたいで混ぜない', () => {
    // Given: 2 つのグループに、それぞれ逆順でタブが入っている
    const tabs = withIndex([
      makeTab(1, 'https://zenn.dev/', { groupId: 10 }),
      makeTab(2, 'https://github.com/', { groupId: 10 }),
      makeTab(3, 'https://scrapbox.io/', { groupId: 20 }),
      makeTab(4, 'https://example.com/', { groupId: 20 }),
    ]);
    const priorityHosts = ['scrapbox.io'];

    // When: 目標の並びを求める
    const result = computeOrder(tabs, priorityHosts);

    // Then: グループ 10 の中、グループ 20 の中でそれぞれソートされる
    assert.deepEqual(result.tabIds, [2, 1, 3, 4]);
  });

  it('分割ビューの 2 タブは左タブのホスト名で並び、隣り合ったまま左右の順を保つ', () => {
    // Given: 左が zenn.dev・右が aaa.example.com の分割ビューと、通常のタブ
    const tabs = withIndex([
      makeTab(1, 'https://zenn.dev/', { splitViewId: 7 }),
      makeTab(2, 'https://aaa.example.com/', { splitViewId: 7 }),
      makeTab(3, 'https://github.com/', { splitViewId: -1 }),
    ]);

    // When: 目標の並びを求める
    const result = computeOrder(tabs, []);

    // Then: 右タブの aaa.example.com ではなく左タブの zenn.dev で並び、1 → 2 の順で隣り合う
    assert.deepEqual(result.tabIds, [3, 1, 2]);
  });

  it('分割ビューどうしはキーの順に関係なく、今の前後関係を保つ', () => {
    // Given: zenn.dev の分割ビューが、aaa.example.com の分割ビューより前にある
    //        （分割ビューのタブは動かすと分割が解除されるので、分割ビューどうしの順序は変えられない）
    const tabs = withIndex([
      makeTab(1, 'https://zenn.dev/', { splitViewId: 7 }),
      makeTab(2, 'https://zenn.dev/b', { splitViewId: 7 }),
      makeTab(3, 'https://example.com/'),
      makeTab(4, 'https://aaa.example.com/', { splitViewId: 8 }),
      makeTab(5, 'https://aaa.example.com/b', { splitViewId: 8 }),
      makeTab(6, 'https://github.com/'),
    ]);

    // When: 目標の並びを求める
    const result = computeOrder(tabs, []);

    // Then: 通常のタブはキー順に並び、分割ビューは zenn.dev → aaa.example.com の順のまま残る
    assert.deepEqual(result.tabIds, [3, 6, 1, 2, 4, 5]);
  });

  it('splitViewId を持たない（古い Chrome の）タブどうしは 1 単位にまとめない', () => {
    // Given: splitViewId プロパティがないタブが並んでいる
    const tabs = withIndex([
      makeTab(1, 'https://zenn.dev/'),
      makeTab(2, 'https://github.com/'),
      makeTab(3, 'https://example.com/'),
    ]);

    // When: 目標の並びを求める
    const result = computeOrder(tabs, []);

    // Then: それぞれが独立してソートされる
    assert.deepEqual(result.tabIds, [3, 2, 1]);
  });

  it('パス付きの優先パターンで、同じホストのタブを分けて並べる', () => {
    // Given: 自分と他人の scrapbox・github のタブが混ざったウィンドウ
    const tabs = withIndex([
      makeTab(1, 'https://github.com/GoogleChrome/chrome-types'),
      makeTab(2, 'https://scrapbox.io/other/page'),
      makeTab(3, 'https://github.com/ko-da-k/seiton-tab'),
      makeTab(4, 'https://scrapbox.io/ko-da-k/page'),
      makeTab(5, 'https://gist.github.com/ko-da-k/abc'),
    ]);
    const patterns = ['scrapbox.io/ko-da-k', 'scrapbox.io', 'gist.github.com', 'github.com/ko-da-k', 'github.com'];

    // When: 目標の並びを求める
    const result = computeOrder(tabs, patterns);

    // Then: 設定の行の順に並ぶ
    assert.deepEqual(result.tabIds, [4, 2, 5, 3, 1]);
  });
});

describe('planMoves: 現在の並びを目標の並びにするための move を求める', () => {
  it('すでに目標どおりに並んでいれば move は不要', () => {
    // Given: 目標と同じ順で並んでいるタブ
    const tabs = withIndex([makeTab(1, 'https://a.example.com/'), makeTab(2, 'https://b.example.com/')]);

    // When: 目標の並び [1, 2] に対する move を求める
    const result = planMoves(tabs, [1, 2]);

    // Then: 空の配列が返る
    assert.deepEqual(result, []);
  });

  /**
   * chrome.tabs.move の動きを再現する。指定したタブを取り除いてから、index の位置に挿入する。
   * つまり index は「移動後にそのタブが来る位置」を表す（Chrome の tabs.move と同じ）。
   */
  function applyMoves(tabIds, moves) {
    let current = [...tabIds];
    for (const { tabIds: moving, index } of moves) {
      current = current.filter((id) => !moving.includes(id));
      current.splice(index, 0, ...moving);
    }
    return current;
  }

  const cases = [
    // Given: 逆順に並んだタブ / When: 昇順を目標にする
    { name: '逆順', current: [3, 2, 1], desired: [1, 2, 3] },
    // Given: 末尾のタブだけ先頭に持ってくる必要がある
    { name: '末尾を先頭へ', current: [2, 3, 4, 1], desired: [1, 2, 3, 4] },
    // Given: 先頭のタブだけ末尾に持っていく必要がある
    { name: '先頭を末尾へ', current: [4, 1, 2, 3], desired: [1, 2, 3, 4] },
    // Given: 前半はそろっていて後半だけがばらばら
    { name: '後半だけ入れ替え', current: [1, 2, 5, 3, 4], desired: [1, 2, 3, 4, 5] },
  ];
  for (const { name, current, desired } of cases) {
    it(`${name}: move を順に適用すると目標の並びになる`, () => {
      const tabs = withIndex(current.map((id) => makeTab(id, `https://${id}.example.com/`)));

      // When: move を求めて適用する
      const moves = planMoves(tabs, desired);
      const result = applyMoves(current, moves);

      // Then: 目標の並びになる
      assert.deepEqual(result, desired);
    });
  }

  it('分割ビューのタブは動かさず、ほかのタブを動かして目標の並びにする', () => {
    // Given: 分割ビュー（1 | 2）の左に、本来は右に来るべきタブ 3 がある
    //        （Chrome 158 では分割ビューのタブを tabs.move で動かすと分割が解除される）
    const tabs = withIndex([
      makeTab(3, 'https://zenn.dev/'),
      makeTab(1, 'https://a.example.com/', { splitViewId: 7 }),
      makeTab(2, 'https://b.example.com/', { splitViewId: 7 }),
    ]);

    // When: 目標の並び [1, 2, 3] に対する move を求める
    const result = planMoves(tabs, [1, 2, 3]);

    // Then: タブ 3 を分割ビューの右へ動かすだけで済ませる
    assert.deepEqual(result, [{ tabIds: [3], index: 2 }]);
  });

  /** シード付きの擬似乱数（mulberry32）。テストの再現性のため Math.random は使わない。 */
  function random(seed) {
    return () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** ピン留め・分割ビュー・通常のタブがランダムに混ざったウィンドウを作る。 */
  function randomWindow(next, maxUnits = 10) {
    const hosts = ['a.example.com', 'b.example.com', 'github.com', 'zenn.dev', 'scrapbox.io'];
    const pick = (list) => list[Math.floor(next() * list.length)];
    const tabs = [];
    let id = 1;
    const pinnedCount = Math.floor(next() * 3);
    for (let i = 0; i < pinnedCount; i++) tabs.push(makeTab(id++, `https://${pick(hosts)}/`, { pinned: true }));
    const unitCount = 1 + Math.floor(next() * maxUnits);
    for (let i = 0; i < unitCount; i++) {
      if (next() < 0.3) {
        const splitViewId = 100 + i;
        tabs.push(makeTab(id++, `https://${pick(hosts)}/${i}`, { splitViewId }));
        tabs.push(makeTab(id++, `https://${pick(hosts)}/${i}`, { splitViewId }));
      } else {
        tabs.push(makeTab(id++, `https://${pick(hosts)}/${i}`, { splitViewId: -1 }));
      }
    }
    return withIndex(tabs);
  }

  it('ランダムなウィンドウでも、分割ビューのタブを動かさずに computeOrder の並びにできる', () => {
    const next = random(20261202);
    for (let trial = 0; trial < 500; trial++) {
      // Given: ピン留め・分割ビュー・通常のタブがランダムに混ざったウィンドウ
      const tabs = randomWindow(next);
      const splitIds = new Set(tabs.filter((tab) => tab.splitViewId !== -1).map((tab) => tab.id));
      const desired = computeOrder(tabs, ['github.com']).tabIds;

      // When: move を求めて適用する
      const moves = planMoves(tabs, desired);
      const result = applyMoves(tabs.map((tab) => tab.id), moves);

      // Then: 目標の並びになり、分割ビューのタブは一度も動かさない
      const context = `trial ${trial}: ${JSON.stringify(tabs.map((tab) => [tab.id, tab.splitViewId, tab.url]))}`;
      assert.deepEqual(result, desired, context);
      assert.ok(moves.every((move) => move.tabIds.every((tabId) => !splitIds.has(tabId))), context);
    }
  });

  it('右へ動かすべきタブが 1 つだけなら、そのタブを 1 回動かすだけで済ませる', () => {
    // Given: 本来は末尾に来るタブ 9 が先頭にある
    const tabs = withIndex([9, 1, 2, 3, 4].map((id) => makeTab(id, `https://${id}.example.com/`)));

    // When: 目標の並び [1, 2, 3, 4, 9] に対する move を求める
    const result = planMoves(tabs, [1, 2, 3, 4, 9]);

    // Then: タブ 9 を末尾へ動かす 1 回だけになる（ほかのタブを 1 つずつ左へ詰めない）
    assert.deepEqual(result, [{ tabIds: [9], index: 4 }]);
  });

  it('リンクから開いたタブが本来の位置より左に挿入されても、1 回で済ませる', () => {
    // Given: タブ 1 から開いたタブ 9 が、Chrome によってタブ 1 のすぐ右に挿入された
    const tabs = withIndex([1, 9, 2, 3, 4].map((id) => makeTab(id, `https://${id}.example.com/`)));

    // When: 目標の並び [1, 2, 3, 9, 4] に対する move を求める
    const result = planMoves(tabs, [1, 2, 3, 9, 4]);

    // Then: タブ 9 を 1 回動かすだけになる
    assert.deepEqual(result, [{ tabIds: [9], index: 3 }]);
  });

  /**
   * move の最小回数を総当たりで求める（planMoves とは独立した検証用の実装）。
   * 動かさないタブの集合は「分割ビューのタブをすべて含み、目標と同じ順序で並んでいる」必要があり、
   * 最小回数 = タブ数 - その集合の最大の大きさ。
   */
  function bruteForceMinMoves(tabs, desired) {
    const position = new Map(desired.map((id, i) => [id, i]));
    const positions = tabs.map((tab) => position.get(tab.id));
    const requiredMask = tabs.reduce((mask, tab, i) => (tab.splitViewId > 0 ? mask | (1 << i) : mask), 0);
    let best = 0;
    for (let mask = 0; mask < 1 << tabs.length; mask++) {
      if ((mask & requiredMask) !== requiredMask) continue;
      let last = -1;
      let size = 0;
      let increasing = true;
      for (let i = 0; i < tabs.length && increasing; i++) {
        if (!(mask & (1 << i))) continue;
        increasing = positions[i] > last;
        last = positions[i];
        size++;
      }
      if (increasing) best = Math.max(best, size);
    }
    return tabs.length - best;
  }

  it('move の回数は、分割ビューを動かさずに済む範囲で常に最小になる', () => {
    const next = random(42);
    for (let trial = 0; trial < 300; trial++) {
      // Given: 総当たりできる大きさ（14 タブ以下）のランダムなウィンドウ
      const tabs = randomWindow(next, 6);
      const desired = computeOrder(tabs, ['github.com']).tabIds;

      // When: move を求める
      const moves = planMoves(tabs, desired);

      // Then: 総当たりで求めた最小回数と一致する
      const context = `trial ${trial}: ${JSON.stringify(tabs.map((tab) => [tab.id, tab.splitViewId, tab.url]))}`;
      assert.equal(moves.length, bruteForceMinMoves(tabs, desired), context);
    }
  });
});

describe('isSortBlocked: ウィンドウを今並べ替えてはいけないか判定する', () => {
  // Chrome 158 で分割ビューを作ると開く「タブを選択」画面の URL
  const SPLIT_PICKER_URL = 'chrome://tab-search.top-chrome/split_new_tab_page.html';

  const cases = [
    // Given: 分割ビューを作った直後で、選択画面の URL がまだ pendingUrl にしかない / Then: 並べ替えない
    {
      name: '選択画面が読み込み前（pendingUrl のみ）なら true',
      tabs: [makeTab(1, 'https://example.com/'), { ...makeTab(2, ''), pendingUrl: SPLIT_PICKER_URL }],
      expected: true,
    },
    // Given: 選択画面が開いていて、ユーザーがタブを選んでいる最中
    {
      name: '選択画面が開いていれば true',
      tabs: [makeTab(1, 'https://example.com/'), makeTab(2, SPLIT_PICKER_URL)],
      expected: true,
    },
    // Given: 通常の新規タブだけがあるウィンドウ / Then: 並べ替えてよい
    {
      name: '通常の新規タブだけなら false',
      tabs: [makeTab(1, 'https://example.com/'), makeTab(2, 'chrome://newtab/')],
      expected: false,
    },
    // Given: 分割ビューの作成が終わったウィンドウ
    {
      name: '作成済みの分割ビューだけなら false',
      tabs: [
        makeTab(1, 'https://example.com/', { splitViewId: 7 }),
        makeTab(2, 'https://example.net/', { splitViewId: 7 }),
      ],
      expected: false,
    },
  ];
  for (const { name, tabs, expected } of cases) {
    it(name, () => {
      // When: 並べ替えてはいけないか判定する
      const result = isSortBlocked(withIndex(tabs));

      // Then: 期待どおりの判定になる
      assert.equal(result, expected);
    });
  }
});
