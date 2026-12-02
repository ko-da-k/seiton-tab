import { normalizeSettings } from './settings.js';

const priorityHosts = document.getElementById('priority-hosts');
const saveStatus = document.getElementById('status');

function triggerRadios() {
  return document.querySelectorAll('input[name="auto-sort-trigger"]');
}

/** 正規化済みの設定を画面に反映する。保存後にも呼び、補正された値（空行の削除など）を見せる。 */
function render(settings) {
  priorityHosts.value = settings.priorityHosts.join('\n');
  for (const radio of triggerRadios()) radio.checked = radio.value === settings.autoSortTrigger;
}

/** 画面の入力値を集める。値の検証と補正は normalizeSettings に任せ、Service Worker と同じルールで扱う。 */
function readForm() {
  return normalizeSettings({
    priorityHosts: priorityHosts.value.split('\n'),
    autoSortTrigger: [...triggerRadios()].find((radio) => radio.checked)?.value,
  });
}

async function save() {
  const settings = readForm();
  await chrome.storage.sync.set(settings);
  render(settings);

  saveStatus.classList.add('shown');
  setTimeout(() => saveStatus.classList.remove('shown'), 1500);
}

document.getElementById('save').addEventListener('click', save);

render(normalizeSettings(await chrome.storage.sync.get(null)));
