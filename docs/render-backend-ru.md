# Развёртывание backend Rusty.Lub на Render без Google Cloud Billing

Эта инструкция запускает существующий backend из `backend/` на Render. Steam OpenID, Firebase Custom Token и Discord OAuth уже реализованы в коде; этот вариант нужен, чтобы дать им публичный HTTPS endpoint без Cloud Run.

## Важно

- Google Cloud Billing и привязка банковской карты для самого размещения backend на Render не нужны.
- Firebase Authentication и Firestore остаются в проекте `rustylub`.
- Для доступа к Firebase всё равно нужны IAM-права и JSON-ключ сервисного аккаунта. Это не включает платный Cloud Run и не требует настройки Billing.
- В Render Blueprint выбран Free instance только для первого запуска и проверки. По документации Render бесплатный backend засыпает после 15 минут без запросов, а пробуждение занимает около минуты. Render не рекомендует Free для production.
- Не загружай JSON-ключ в GitHub, не отправляй его в чат и не добавляй в переменные frontend с префиксом `VITE_`.
- Этот способ запускает backend API, но не переносит Firebase и не включает автоматически Cloud Scheduler. Планировщик VIP Queue Pass остаётся отдельной задачей; не считай автоматическое продление/снятие VIP работающим до отдельной настройки worker.

## 1. Создать сервисный аккаунт для backend

В Google Cloud Console выбери проект `rustylub` → IAM & Admin → Service Accounts.

Создай отдельный аккаунт, например:

`rustylub-backend@rustylub.iam.gserviceaccount.com`

Выдай ему минимально необходимые роли на проекте:

- **Firebase Authentication Admin** — управление Firebase Authentication users и выпуск custom tokens.
- **Cloud Datastore User** — чтение и запись документов Firestore.

Для этого варианта backend использует приватный ключ сервисного аккаунта локально через файл credentials. Роль Service Account Token Creator для IAM signing не требуется, пока используется этот JSON-ключ. Не выдавай Owner или Editor.

Создай JSON key для этого service account и сохрани файл локально. Если Google Cloud запрещает создание ключей политикой организации, остановись и не отключай защитные политики наугад.

## 2. Создать Render Blueprint

1. Открой https://render.com/ и войди через GitHub.
2. Разреши Render доступ к репозиторию `RustyLub/GAME-SERVER`.
3. В Render выбери **New → Blueprint**.
4. Выбери репозиторий `RustyLub/GAME-SERVER` и ветку `main`.
5. Render обнаружит корневой `render.yaml`. Проверь, что сервис называется `rustylub-auth`, регион Frankfurt, Root Directory `backend`, Health Check `/health`, план Free.
6. Создай Blueprint. Дождись первого deploy. До добавления credentials сервис может завершиться с ошибкой — это ожидаемо, пока не добавлен ключ Firebase.

## 3. Добавить Firebase credentials в Render

Открой созданный сервис → **Environment**.

### Secret File

В разделе **Secret Files** нажми **Add file**:

- File name: `firebase-service-account.json`
- Contents: вставь всё содержимое скачанного JSON-ключа сервисного аккаунта.

Render предоставляет такой файл приложению по пути `/etc/secrets/firebase-service-account.json`. Не добавляй файл в репозиторий.

### Environment Variables

Blueprint уже задаёт:

`GOOGLE_APPLICATION_CREDENTIALS=/etc/secrets/firebase-service-account.json`

Проверь, что значение присутствует. Сохрани изменения через **Save, rebuild, and deploy**.

## 4. Проверить backend

После успешного deploy открой URL сервиса, который показан в Render, например:

`https://rustylub-auth.onrender.com/health`

Ожидаемый ответ:

`{"ok":true}`

Используй именно фактический URL из Render — имя домена может отличаться, если оно занято.

## 5. Подключить frontend к backend

В GitHub открой:

`RustyLub/GAME-SERVER → Settings → Secrets and variables → Actions → Variables`

Создай или обнови Repository Variable:

- Name: `VITE_API_BASE_URL`
- Value: фактический HTTPS URL Render без завершающего слеша, например `https://rustylub-auth.onrender.com`.

Это публичный адрес API, не секрет. Не помещай туда JSON-ключ.

После сохранения запусти GitHub Actions → **Deploy to GitHub Pages** → **Run workflow** (или дождись автоматического запуска после следующего commit). Workflow уже передаёт `VITE_API_BASE_URL` в Vite build.

## 6. Проверить Steam-вход

1. Убедись, что Firebase Authentication → Settings → Authorized domains содержит `rusty-lub.online` и `rusty-lub.ru`.
2. Открой опубликованный сайт и страницу аккаунта.
3. Нажми «Войти через Steam».
4. Steam должен вернуть браузер на backend callback, после чего backend перенаправит на сайт с одноразовым кодом.
5. Frontend обменяет код на Firebase Custom Token и выполнит `signInWithCustomToken`.
6. В Firebase Authentication → Users должен появиться пользователь с UID вида `steam_<SteamID64>`.

Если вход не прошёл, сначала проверь Render Logs. Не публикуй в чат содержимое JSON-ключа, Steam API key, Discord secret или RCON password.

## 7. Что остаётся после запуска

- Steam login и Firebase Custom Token — можно проверять после успешного deploy.
- Discord linking — потребует заполнить `DISCORD_CLIENT_ID` и `DISCORD_CLIENT_SECRET` в Render и зарегистрировать redirect URL `<RENDER_URL>/auth/discord/callback` в Discord Developer Portal.
- Steam display name/avatar — без `STEAM_API_KEY` backend использует запасное имя `Steam Player`; сам вход через Steam от ключа не зависит.
- VIP scheduler/reconciliation — не считать включённым. Текущий worker рассчитан на отдельный защищённый вызов и должен быть настроен отдельно.
- Free Render service засыпает после 15 минут без входящего трафика; первое обращение после сна может ждать примерно минуту. Для постоянной работы потребуется сервис без spin-down.

## Официальные материалы

- Render Web Services: https://render.com/docs/web-services
- Render Free instances and limitations: https://render.com/docs/free
- Render environment variables and secret files: https://render.com/docs/configure-environment-variables
