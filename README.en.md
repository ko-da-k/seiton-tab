# seiton-tab

[English](README.en.md) | [日本語](README.md)

A Chrome extension that tidies up your tabs.
It sorts the tabs in a window alphabetically by the domain (host name) of their URLs.

## Order

```
[Pinned] [Tab Group A] [Tab Group B] ... [Ungrouped tabs]
```

- **Pinned tabs** are never moved
- **Tab Groups** are gathered at the front. The order of the groups themselves is kept as it is
- Tabs inside each group, and the ungrouped tabs, are each sorted as follows
  1. Your **priority URLs** (a line higher in the list comes first)
  2. Host name, alphabetically (a leading `www.` is ignored)
  3. Path, for tabs with the same host name (query parameters and fragments are ignored)
  4. The original order, if those are the same too
  5. Pages other than http(s), such as `chrome://` pages and new tabs, go last

Split views are sorted by their left tab.

## When tabs are sorted

| When | Default | Setting |
| --- | --- | --- |
| You open a new tab | On | Also sort when a page navigates / Turn off |
| You click the toolbar icon | Always | - |

Sorting on a new tab happens the moment the tab is created.
An empty new tab is placed at the end, so the new tab itself stays put and only the existing tabs are tidied.
Once you type an address and open a page in it, the tab moves to its place the next time you open a new tab or click the icon.

While a split view is being created (while the picker for choosing its tab is open), that window is not sorted, because moving tabs then breaks the split view being created.

## Install

1. Clone this repository
2. Open `chrome://extensions` and turn on **Developer mode** in the top right
3. Click **Load unpacked** and choose the cloned directory

Requires Chrome 120 or later. Split views are handled only in versions of Chrome that support them.

## Settings

Open them from the extension's details in `chrome://extensions`, or by right-clicking the icon and choosing **Options**.

Write one priority URL per line, as either `host` or `host/path`.

- Hosts match by suffix, label by label. `github.com` matches `gist.github.com` but not `notgithub.com`
- Paths match by prefix, segment by segment. `github.com/ko-da-k` matches `github.com/ko-da-k/repo` but not `github.com/ko-da-k-other`. Paths are case-sensitive
- A tab that matches more than one line goes with the higher line
- You may include `https://`, `www.` or a trailing `/` (they are removed when saved)

Example

```
scrapbox.io/ko-da-k
scrapbox.io
gist.github.com
github.com/ko-da-k
github.com
hatenablog.com
```

With this list, tabs are ordered as follows, and tabs that match none of the lines come after them in alphabetical order.

1. `scrapbox.io/ko-da-k/...`
2. Other `scrapbox.io` tabs
3. `gist.github.com` (even with a path under `/ko-da-k/...`, the higher line matches first)
4. `github.com/ko-da-k/...`
5. Other `github.com` tabs
6. `*.hatenablog.com`

## Development

There are no dependencies. Tests run on Node's built-in test runner.

```sh
node --test
```

The same tests are registered as a pre-commit job in `lefthook.yml`. jj does not run git hooks, so run them with `jj check` (an alias that calls `lefthook run pre-commit`).

## License

[MIT](LICENSE)
