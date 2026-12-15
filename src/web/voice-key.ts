import { control as $ } from './dom.js';

// Keep the workbench credential out of the SDK, settings exports and DOM.
// IndexedDB can clone a non-extractable CryptoKey. Scripts running on this
// origin can still use it, so this is for a trusted local workbench only.
interface StoredKey {
  wrappingKey: CryptoKey;
  iv: Uint8Array<ArrayBuffer>;
  ciphertext: ArrayBuffer;
  mask: string;
}
const storeName = 'credentials';
const provider = 'minimax';
function canStoreKey() {
  try {
    return Boolean(globalThis.crypto?.subtle && globalThis.indexedDB);
  } catch {
    // A browser with storage disabled can throw on property access.
    return false;
  }
}

function transact<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    const open = indexedDB.open('OpenLipSync.workbench', 1);
    open.onupgradeneeded = () => open.result.createObjectStore(storeName);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction(storeName, mode);
        const request = run(tx.objectStore(storeName));
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error);
      } catch (err) {
        reject(err);
      } finally {
        db.close();
      }
    };
  });
}

const loadKey = () => transact<StoredKey | undefined>('readonly', (store) => store.get(provider));

async function saveKey(value: string) {
  const wrappingKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    wrappingKey,
    new TextEncoder().encode(value),
  );
  // Never reveal all the characters of an unusually short value.
  const mask = value.length > 8 ? value.slice(0, 4) + '*****' + value.slice(-4) : '*****';
  const record: StoredKey = { wrappingKey, iv, ciphertext, mask };
  await transact('readwrite', (store) => store.put(record, provider));
  return mask;
}

// Only the two speech POSTs obtain a header. The server owns its fallback
// key and never sends it to the browser.
async function readAuthorization(): Promise<Record<string, string>> {
  try {
    const record = await loadKey();
    if (!record) return {};
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: record.iv },
      record.wrappingKey,
      record.ciphertext,
    );
    return { Authorization: 'Bearer ' + new TextDecoder().decode(plain) };
  } catch {
    throw Error('无法读取本地 Key，请重新保存或清除。');
  }
}

export function setupVoiceKey() {
  const input = $('apiKey');
  const error = $('keyError');
  const save = $('saveKey');
  let mask = '';
  let editing = false;
  let pending = false;
  function showError(message = '') {
    error.hidden = !message;
    error.textContent = message;
  }
  function show(next: string, edit = false) {
    mask = next;
    editing = edit;
    input.value = '';
    $('keyMask').textContent = mask;
    $('keyEditor').hidden = Boolean(mask) && !edit;
    $('keyHint').hidden = Boolean(mask);
    $('cancelKey').hidden = !edit;
    $('savedKey').hidden = !mask || edit;
    showError();
  }
  async function update(action: 'load' | 'save' | 'clear') {
    if (pending) return;
    const value = input.value.trim();
    if (action === 'save' && !/^[!-~]+$/.test(value)) {
      showError('请输入有效的 MiniMax API Key，不要包含空格。');
      input.focus();
      return;
    }
    pending = true;
    const controls = [input, save, $('clearKey'), $('cancelKey'), $('editKey')];
    for (const el of controls) el.disabled = true;
    try {
      if (action === 'save') show(await saveKey(value));
      else if (action === 'clear') {
        await transact('readwrite', (store) => store.delete(provider));
        show('');
      } else show((await loadKey())?.mask ?? '');
    } catch {
      showError('无法访问本地 Key，请检查浏览器的存储权限。');
    } finally {
      pending = false;
      for (const el of controls) el.disabled = false;
    }
  }
  if (!canStoreKey()) {
    $('keyEditor').hidden = true;
    $('keyHint').textContent = '当前浏览器无法安全保存 Key，将使用服务端配置。';
    return async (): Promise<Record<string, string>> => ({});
  }
  save.onclick = () => update('save');
  $('editKey').onclick = () => {
    show(mask, true);
    input.focus();
  };
  $('cancelKey').onclick = () => show(mask);
  $('clearKey').onclick = () => update('clear');
  input.onkeydown = (event) => {
    if (event.isComposing) return;
    if (event.key === 'Enter') save.click();
    if (event.key === 'Escape') show(mask);
  };
  input.oninput = () => showError();
  // Sync changes made in another tab without overwriting an unfinished edit.
  window.addEventListener('focus', () => {
    if (!editing && !input.value) void update('load');
  });
  void update('load');

  return async () => {
    if (input.value.trim()) throw Error('请先保存输入的 Key，或清空输入框后再试读。');
    if (pending) throw Error('正在更新本地 Key，请稍后再试。');
    return readAuthorization();
  };
}
