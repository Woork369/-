// Прокси Лето. Подключать ПЕРВЫМ скриптом в <head> на каждой странице.
(function () {
    // ↓↓↓ ВСТАВЬТЕ СЮДА АДРЕС СЕРВИСА С RENDER (без / в конце)
    const DEFAULT_PROXY = 'https://leto-proxy-ht28.onrender.com';
    const DIRECT = 'https://rvmtghettsndnnhdeasx.supabase.co';

    const clean = u => String(u || '').trim().replace(/\/+$/, '');
    const SLOW_MS = 7000; // сколько ждать прямое подключение
    const always = localStorage.getItem('leto_proxy_enabled') === 'true';
    const auto = localStorage.getItem('leto_proxy_auto') === 'true';
    let custom = clean(localStorage.getItem('leto_proxy_url'));
    if (custom === DEFAULT_PROXY) custom = '';
    const proxy = custom || DEFAULT_PROXY;
    let switched = auto && sessionStorage.getItem('leto_proxy_switched') === 'true';
    const active = () => always || switched;

    const toProxy = u => u.split(DIRECT).join(proxy)
        .split(DIRECT.replace('https', 'wss')).join(proxy.replace('https', 'wss'));
    const swap = u => active() ? toProxy(u) : u;

    // Картинки, аватары, голосовые и файлы тоже идут через прокси
    const fix = el => ['src', 'href', 'style'].forEach(a => {
        const v = el.getAttribute(a);
        if (active() && v && v.includes(DIRECT)) el.setAttribute(a, toProxy(v));
    });
    const fixTree = n => { fix(n); n.querySelectorAll('[src],[href],[style]').forEach(fix); };

    function switchToProxy() {
        if (switched) return;
        switched = true;
        sessionStorage.setItem('leto_proxy_switched', 'true');
        fixTree(document.documentElement);
    }

    if (always || auto) {
        const realFetch = window.fetch.bind(window);
        const viaProxy = (input, init) => input instanceof Request
            ? realFetch(new Request(toProxy(input.url), input), init)
            : realFetch(toProxy(String(input)), init);

        window.fetch = async function (input, init) {
            const url = input instanceof Request ? input.url : String(input);
            if (!url.startsWith(DIRECT)) return realFetch(input, init);
            if (active()) return viaProxy(input, init);

            // Повторяем только чтение, чтобы сообщения не отправлялись дважды
            const method = ((init && init.method) || input.method || 'GET').toUpperCase();
            if (method !== 'GET' && method !== 'HEAD') return realFetch(input, init);

            const outer = (init && init.signal) || input.signal;
            const ctrl = new AbortController();
            if (outer) {
                if (outer.aborted) ctrl.abort();
                outer.addEventListener('abort', () => ctrl.abort());
            }
            const timer = setTimeout(() => ctrl.abort(), SLOW_MS);
            try {
                return await realFetch(input, Object.assign({}, init, { signal: ctrl.signal }));
            } catch (e) {
                if ((outer && outer.aborted) || !navigator.onLine) throw e;
                const res = await viaProxy(input, init);
                switchToProxy();
                return res;
            } finally {
                clearTimeout(timer);
            }
        };

        const realOpen = XMLHttpRequest.prototype.open;
        XMLHttpRequest.prototype.open = function (method, url, ...rest) {
            return realOpen.call(this, method, swap(String(url)), ...rest);
        };

        const RealWS = window.WebSocket;
        window.WebSocket = class extends RealWS {
            constructor(url, protocols) { super(swap(String(url)), protocols); }
        };

        new MutationObserver(list => list.forEach(m => {
            if (m.type === 'attributes') return fix(m.target);
            m.addedNodes.forEach(n => { if (n.nodeType === 1) fixTree(n); });
        })).observe(document.documentElement, {
            subtree: true, childList: true, attributes: true, attributeFilter: ['src', 'href', 'style']
        });

        // Заранее будим сервер на Render
        if (auto && !active()) realFetch(proxy + '/health', { cache: 'no-store' }).catch(() => {});
    }

    // Раздел «Прокси-сервер» в настройках
    document.addEventListener('DOMContentLoaded', () => {
        const $ = id => document.getElementById(id);
        const toggle = $('toggle-proxy');
        if (!toggle) return;
        const autoToggle = $('toggle-proxy-auto');
        const field = $('proxy-url');
        const testBtn = $('proxy-test-btn');
        toggle.checked = always;
        autoToggle.checked = auto;
        field.value = custom;

        function show(state, title, note) {
            $('proxy-card').dataset.state = state;
            $('proxy-title').textContent = title;
            $('proxy-status').textContent = note;
        }
        if (active()) show('on', 'Через прокси', always ? 'Включён постоянно' : 'Включился из-за плохой связи');
        else show('off', 'Напрямую', auto ? 'Прокси включится, если связь подведёт' : 'Прокси выключен');

        async function check() {
            const url = clean(field.value) || DEFAULT_PROXY;
            if (!url.startsWith('https://')) {
                show('error', 'Неверный адрес', 'Он должен начинаться с https://');
                return false;
            }
            testBtn.disabled = true;
            show('wait', 'Подключаюсь…', 'Это может занять около минуты');
            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), 90000);
            const start = Date.now();
            let ok = false;
            try {
                const res = await fetch(url + '/health', { cache: 'no-store', signal: ctrl.signal });
                ok = res.ok && (await res.text()) === 'leto-proxy ok';
            } catch (e) {}
            clearTimeout(timer);
            testBtn.disabled = false;
            if (ok) show('on', 'Прокси отвечает', 'Ответ за ' + (Date.now() - start) + ' мс');
            else show('error', 'Прокси не отвечает', 'Проверьте интернет или адрес сервера');
            return ok;
        }

        function save() {
            localStorage.setItem('leto_proxy_url', clean(field.value));
            localStorage.setItem('leto_proxy_enabled', String(toggle.checked));
            localStorage.setItem('leto_proxy_auto', String(autoToggle.checked));
            sessionStorage.removeItem('leto_proxy_switched');
            location.reload();
        }

        testBtn.addEventListener('click', check);
        toggle.addEventListener('change', async () => {
            if (toggle.checked && !(await check())) { toggle.checked = false; return; }
            save();
        });
        autoToggle.addEventListener('change', save);
        field.addEventListener('change', async () => { if (await check()) save(); });
    });
})();
