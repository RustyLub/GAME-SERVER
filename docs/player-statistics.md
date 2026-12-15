# Статистика игроков Rusty.Lub — настройка и запуск

## Как устроена статистика

Сайт получает статистику от Carbon-плагина через backend `rustylub-auth`. Плагин собирает игровые события и отправляет их пакетами. Backend проверяет секрет, защищает события от повторной обработки и сохраняет показатели в Firestore.

Публичный рейтинг показывает только данные игроков, которые отдельно разрешили публикацию в личном кабинете и выбрали категории данных. Без согласия игрока его показатели не попадают в публичный рейтинг. Собственные показатели игрок может смотреть после входа через Steam.

Публикация сайта сама по себе не запускает сбор. Для этого нужны секрет на Render и установленный/настроенный Carbon-плагин. Статистику за время до установки плагина восстановить нельзя.

## 1. Настроить секрет на Render

Сгенерируйте длинный случайный секрет (не менее 32 байт):

```bash
openssl rand -hex 32
```

Откройте Render → сервис `rustylub-auth` → Environment и добавьте переменную:

- `RUST_STATS_INGEST_SECRET` — сгенерированная строка.

Сохраните значение именно как secret environment variable. Не добавляйте его в GitHub, исходники, frontend-переменные или этот документ. После сохранения Render должен перезапустить сервис.

Публичный адрес backend:

```
https://rustylub-auth.onrender.com
```

Проверка доступности:

```
GET https://rustylub-auth.onrender.com/health
```

Ожидаемый ответ: HTTP 200 и `{"ok":true}`.

## 2. Установить Carbon-плагин

Файл плагина находится в репозитории:

```
carbon/RustyLubPlayerStats.cs
```

1. Скопируйте его в папку плагинов Carbon на Rust-сервере.
2. Загрузите:

   ```text
   c.load RustyLubPlayerStats
   ```

3. После первой загрузки откройте конфиг Carbon, обычно:

   ```
   carbon/config/RustyLubPlayerStats.json
   ```

4. Укажите endpoint:

   ```
   https://rustylub-auth.onrender.com/internal/rust-stats/event
   ```

5. В поле `Ingestion secret` вставьте то же значение, которое задано на Render в `RUST_STATS_INGEST_SECRET`.
6. Перезагрузите плагин:

   ```text
   c.reload RustyLubPlayerStats
   ```

Плагин использует API совместимости Oxide, предоставляемый Carbon; устанавливать Oxide/uMod отдельно не нужно. Команды управления выше — команды Carbon.

Плагин сохраняет очередь неотправленных событий и повторяет отправку при временной недоступности backend. Пакеты статистики ограничены 40 игроками.

## 3. Проверить приём событий

Защищённый endpoint:

```
POST https://rustylub-auth.onrender.com/internal/rust-stats/event
Authorization: Bearer <RUST_STATS_INGEST_SECRET>
Content-Type: application/json
```

Не отправляйте секрет в браузере и не проверяйте endpoint публичным запросом без авторизации. После настройки проверьте консоль сервера: при успешной отправке очередь плагина должна уменьшаться; при ошибке HTTP событие остаётся в очереди.

Публичные методы:

- `GET /public/player-stats?scope=current&sort=kills&limit=50` — текущий период;
- `GET /public/player-stats?scope=alltime&sort=playtimeSeconds&limit=50` — всё время;
- `GET /public/player-stats/wipes` — архив периодов;
- `GET /public/player-stats?scope=current&wipeId=WIPE_ID&sort=pvpKills` — выбранный период.

Сортировка: `kills`, `deaths`, `pvpKills`, `playtimeSeconds`, `resourcesGathered`.

## 4. Где хранятся данные

Firestore:

- `rustStatsPlayers` — общие показатели игрока;
- `rustStatsWipes/{wipeId}/players` — показатели по отдельным периодам;
- `rustStatsWipes` — архив периодов;
- `rustStatsEvents` — защита от повторной обработки событий;
- `publicStatsConsents` и `publicStatsConsentEvents` — текущее согласие и история его изменения.

Секрет приёма статистики хранится только в окружении backend и конфиге Carbon-плагина. Он не должен попадать в публичный frontend.
