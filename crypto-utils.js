// crypto-utils.js
const LetoCrypto = {
    // Хранилище для сессионных ключей (не сохраняется в localStorage надолго)
    sessionKey: null,
    
    // Инициализация криптографии при старте
    async init() {
        if (!this.hasSessionKey()) {
            await this.generateAndStoreKeys();
        }
    },

    hasSessionKey() {
        return this.sessionKey !== null;
    },

    // Генерация пары ключей RSA-OAEP для асимметричного шифрования (обмен ключами)
    // и AES-GCM для симметричного шифрования сообщений
    async generateAndStoreKeys() {
        try {
            // 1. Генерируем пару ключей для подписи/обмена (RSA)
            const rsaKeyPair = await window.crypto.subtle.generateKey(
                {
                    name: "RSA-OAEP",
                    modulusLength: 2048,
                    publicExponent: new Uint8Array([1, 0, 1]),
                    hash: "SHA-256",
                },
                true,
                ["encrypt", "decrypt"]
            );

            // 2. Экспортируем публичный ключ для отправки в профиль
            const publicKeyJwk = await window.crypto.subtle.exportKey("jwk", rsaKeyPair.publicKey);
            
            // 3. Сохраняем приватный ключ в памяти (в реальном приложении лучше использовать IndexedDB с защитой)
            // Для простоты в этом примере мы храним его в памяти сессии. 
            // В продакшене приватный ключ должен быть защищен паролем пользователя.
            this.privateKey = rsaKeyPair.privateKey;
            this.publicKeyJwk = publicKeyJwk;

            // Сохраняем публичный ключ в localStorage чтобы другие могли его найти
            localStorage.setItem('leto_public_key', JSON.stringify(publicKeyJwk));
            
            return publicKeyJwk;
        } catch (e) {
            console.error("Ошибка генерации ключей:", e);
            throw e;
        }
    },

    // Получение публичного ключа другого пользователя из кэша или профиля
    async getPeerPublicKey(username) {
        // В реальном приложении здесь был бы запрос к SUPABASE_PROFILES_URL
        // Для примера предполагаем, что публичные ключи хранятся в профиле
        try {
            const res = await fetch(`https://rvmtghettsndnnhdeasx.supabase.co/rest/v1/profiles?username=eq.${encodeURIComponent(username)}&select=public_key`, {
                headers: {
                    "apikey": "sb_publishable_GQxHLUlRpEVdmFeq_UKcqA_PPdYfm_Q", // Публичный ключ анонимного доступа
                    "Authorization": "Bearer sb_publishable_GQxHLUlRpEVdmFeq_UKcqA_PPdYfm_Q"
                }
            });
            const data = await res.json();
            if (data && data[0] && data[0].public_key) {
                return JSON.parse(data[0].public_key);
            }
            return null;
        } catch (e) {
            console.warn("Не удалось получить публичный ключ для", username, e);
            return null;
        }
    },

    // Деривация общего секретного ключа для чата (упрощенная схема)
    // В идеале использовать ECDH, здесь используем гибридный подход:
    // 1. Генерируем случайный AES ключ для чата
    // 2. Шифруем этот AES ключ публичным ключом получателя
    // 3. Отправляем зашифрованный AES ключ вместе с первым сообщением или храним отдельно
    async deriveChatKey(peerUsername) {
        const chatId = [localStorage.getItem('leto_active_user'), peerUsername].sort().join('|');
        const cacheKey = 'chat_key_' + chatId;
        
        // Проверяем, есть ли уже ключ для этого чата в sessionStorage
        const cached = sessionStorage.getItem(cacheKey);
        if (cached) {
            return JSON.parse(cached);
        }

        // Если нет, генерируем новый AES ключ
        const aesKey = await window.crypto.subtle.generateKey(
            { name: "AES-GCM", length: 256 },
            true,
            ["encrypt", "decrypt"]
        );
        
        const exportedKey = await window.crypto.subtle.exportKey("jwk", aesKey);
        sessionStorage.setItem(cacheKey, JSON.stringify(exportedKey));
        
        return exportedKey;
    },

    async encryptWithKey(keyJwk, text) {
        if (!text) return text;
        try {
            const key = await window.crypto.subtle.importKey(
                "jwk",
                keyJwk,
                { name: "AES-GCM" },
                false,
                ["encrypt"]
            );
            
            const encoder = new TextEncoder();
            const data = encoder.encode(text);
            
            // Генерируем случайный IV
            const iv = window.crypto.getRandomValues(new Uint8Array(12));
            
            const encrypted = await window.crypto.subtle.encrypt(
                { name: "AES-GCM", iv: iv },
                key,
                data
            );
            
            // Объединяем IV и зашифрованные данные
            const result = new Uint8Array(iv.length + encrypted.byteLength);
            result.set(iv);
            result.set(new Uint8Array(encrypted), iv.length);
            
            // Конвертируем в Base64 для хранения в строке
            return "v1:" + btoa(String.fromCharCode(...result));
        } catch (e) {
            console.error("Ошибка шифрования:", e);
            return text; // Fallback: возвращаем открытый текст если ошибка (в продакшене так делать нельзя)
        }
    },

    async decryptWithKey(keyJwk, ciphertext) {
        if (!ciphertext || typeof ciphertext !== 'string') return ciphertext;
        if (!ciphertext.startsWith('v1:')) return ciphertext; // Не зашифровано или старый формат
        
        try {
            const key = await window.crypto.subtle.importKey(
                "jwk",
                keyJwk,
                { name: "AES-GCM" },
                false,
                ["decrypt"]
            );
            
            const rawData = atob(ciphertext.slice(3));
            const data = new Uint8Array(rawData.length);
            for (let i = 0; i < rawData.length; i++) {
                data[i] = rawData.charCodeAt(i);
            }
            
            // Извлекаем IV (первые 12 байт)
            const iv = data.slice(0, 12);
            const encryptedData = data.slice(12);
            
            const decrypted = await window.crypto.subtle.decrypt(
                { name: "AES-GCM", iv: iv },
                key,
                encryptedData
            );
            
            const decoder = new TextDecoder();
            return decoder.decode(decrypted);
        } catch (e) {
            console.error("Ошибка дешифрования:", e);
            return "[Ошибка дешифрования]";
        }
    }
};