// ☀️ Одноразовое обновление: вывод ключа из пароля + шифрование старых данных
document.addEventListener('DOMContentLoaded', async () => {

    const pending = localStorage.getItem('leto_pending_user');
    const active  = localStorage.getItem('leto_active_user');
    const user    = active || pending;

    if (localStorage.getItem('leto_encryption_v1') === 'true' && active) {
        window.location.replace('messenger.html');
        return;
    }
    if (!user) { window.location.replace('index.html'); return; }

    const pwInput  = document.getElementById('upgrade-password');
    const consent  = document.getElementById('consent-check');
    const btn      = document.getElementById('update-btn');
    const statusEl = document.getElementById('upgrade-status');

    function setStatus(t, c) {
        statusEl.textContent = t;
        statusEl.className = 'status' + (c ? ' ' + c : '');
    }

    pwInput.addEventListener('input', () => {
        consent.disabled = pwInput.value.length < 6;
        if (consent.disabled) consent.checked = false;
        btn.disabled = !consent.checked || consent.disabled;
    });
    consent.addEventListener('change', () => { btn.disabled = !consent.checked; });

    const PROFILES_URL = SUPABASE_CONFIG.url + '/rest/v1/' + SUPABASE_CONFIG.tables.profiles;

    btn.addEventListener('click', async () => {
        const password = pwInput.value;
        if (password.length < 6) { setStatus('Пароль слишком короткий', 'err'); return; }

        btn.disabled = true;
        setStatus('Готовим ключ…');

        try {
            // 1) Выводим ключ из пароля
            const key = await LetoCrypto.deriveKey(user, password);
            await LetoCrypto.setSessionKey(key);

            // 2) Проверяем, что ключ совпадает с тем, что уже в базе
            //    (если в базе уже есть зашифрованный email — расшифруем его)
            setStatus('Проверяем данные…');
            const res = await fetch(
                PROFILES_URL + '?username=eq.' + encodeURIComponent(user) +
                '&select=notify_email',
                { method: 'GET', headers: HEADERS_GET }
            );
            const rows = await res.json();
            const curEmail = rows && rows[0] ? rows[0].notify_email : null;

            let verified = true;
            if (curEmail && LetoCrypto.isEncrypted(curEmail)) {
                const test = await LetoCrypto.decryptText(curEmail);
                if (test === null) {
                    verified = false;
                    setStatus('Пароль не подходит к текущим данным аккаунта', 'err');
                    LetoCrypto.clearSessionKey();
                    btn.disabled = false;
                    return;
                }
            }

            // 3) Если email ещё plaintext — шифруем
            if (curEmail && !LetoCrypto.isEncrypted(curEmail)) {
                setStatus('Шифруем email…');
                const enc = await LetoCrypto.encryptText(curEmail);
                await fetch(PROFILES_URL + '?username=eq.' + encodeURIComponent(user), {
                    method: 'PATCH', headers: HEADERS,
                    body: JSON.stringify({ notify_email: enc })
                });
            }

            // 4) Шифруем сообщения пользователя (старые plaintext)
            setStatus('Шифруем сообщения…');
            await encryptExistingMessages(user);

            // 5) Флаг
            localStorage.setItem('leto_encryption_v1', 'true');
            setStatus('Готово! Переходим…', 'ok');
            setTimeout(() => {
                window.location.replace(active ? 'messenger.html' : '2fa.html');
            }, 700);
        } catch (e) {
            console.error(e);
            setStatus('Ошибка: ' + (e.message || e), 'err');
            btn.disabled = false;
        }
    });
});

// Шифрует все старые plaintext-сообщения пользователя в Supabase
async function encryptExistingMessages(username) {
    const url = SUPABASE_CONFIG.url + '/rest/v1/messages' +
        '?or=(sender.eq.' + encodeURIComponent(username) +
        ',receiver.eq.' + encodeURIComponent(username) + ')&select=id,text';

    const res = await fetch(url, { headers: HEADERS_GET });
    const rows = await res.json();
    if (!rows || !Array.isArray(rows)) return;

    for (const m of rows) {
        if (!m.text || LetoCrypto.isEncrypted(m.text)) continue;
        try {
            const enc = await LetoCrypto.encryptText(m.text);
            await fetch(
                SUPABASE_CONFIG.url + '/rest/v1/messages?id=eq.' + m.id,
                { method: 'PATCH', headers: HEADERS,
                  body: JSON.stringify({ text: enc }) }
            );
        } catch (e) {
            console.warn('Не удалось зашифровать сообщение', m.id, e);
        }
    }
}