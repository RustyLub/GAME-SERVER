# Rusty.Lub Admin Dashboard

Отдельная панель управления проекта Rusty.Lub. UI построен на исходном коде [satnaing/shadcn-admin](https://github.com/satnaing/shadcn-admin), сохранены MIT license и upstream notices.

## Сборка

Из корня репозитория:

```bash
npx pnpm@12.23.0 --dir admin-dashboard install --no-frozen-lockfile
npx pnpm@12.23.0 --dir admin-dashboard run build
node scripts/copy-admin-dashboard.mjs
```

Сборка публикуется в `/admin-v2/`. Вход использует ту же Firebase Auth-сессию, которую создаёт Steam-авторизация сайта. Отдельной email/password-регистрации нет.

## Разделы

- Обзор: реальные агрегаты из `GET /cms/overview`.
- Игроки: `/cms/users`, блокировки и роли.
- VIP: владелец проекта, существующий Carbon bridge.
- Заказы: read-only список `/admin/orders`.
- Промокоды: создание, отключение и удаление через `/cms/promos`.
- Контент: `/cms/content`.
- Журнал: `/cms/audit`, только владелец.

Все права повторно проверяются backend. Скрытие разделов в интерфейсе не является контролем доступа. Платёжные операции в этой панели не запускаются; подключение Platega не считается завершённым.
