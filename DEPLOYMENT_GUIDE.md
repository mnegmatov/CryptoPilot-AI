# DEPLOYMENT_GUIDE.md — Инструкция по развёртыванию и эксплуатации

## 1. Переменные окружения (Vercel)

| Переменная | Обязательность | Назначение |
| :--- | :--- | :--- |
| `UPSTASH_REDIS_REST_URL` | Обязательно в prod | Хранение всех 7 виртуальных счетов и блокировок |
| `UPSTASH_REDIS_REST_TOKEN` | Обязательно в prod | Токен доступа к Redis REST |
| `CRON_SECRET` | Обязательно в prod | Bearer-токен защиты `/api/cron/*` |
| `ADMIN_API_SECRET` | Рекомендуется | Токен для ручного сброса, Emergency Stop и отката модели |
| `QSTASH_CURRENT_SIGNING_KEY` | Опционально | HMAC-проверка подписи QStash |
| `QSTASH_NEXT_SIGNING_KEY` | Опционально | Ротация ключа QStash |
| `GEMINI_API_KEY` | Опционально | Нарративные объяснения в терминале (не участвует в ордерах) |
| `TELEGRAM_BOT_TOKEN` | Опционально | Токен бота Telegram для уведомлений об открытиях, закрытиях и рисках |
| `TELEGRAM_CHAT_ID` | Опционально | ID чата/канала Telegram для доставки уведомлений |
| `EXECUTION_MODE` | Опционально | `paper` (по умолчанию) или `binance_testnet` (`live` заблокирован в коде) |
| `BINANCE_TESTNET_API_KEY` | Опционально | Ключ Binance Spot Testnet для зеркалирования LONG-сделок |
| `BINANCE_TESTNET_API_SECRET` | Опционально | Секрет Binance Spot Testnet для зеркалирования LONG-сделок |

## 2. Изолированные ключи Redis

- `cryptopilot:paper:v1` — Model D LONG
- `cryptopilot:paper:breakout:v1` — Breakout LONG
- `cryptopilot:shadow:cross20:v1` — Cross20 LONG
- `cryptopilot:paper:shorts:v1` — Cross20 / Model D / Breakout SHORT
- `cryptopilot:ai-pilot:v1` — AI Pilot (бот №7)
- `cryptopilot:ai-pilot:lock` — распределённая блокировка AI Pilot
- `cryptopilot:ai-pilot:backup:<version>` — автоматическая резервная копия перед сбросом

## 3. Автоматизация QStash (без дублирования расписаний)

AI Pilot встроен изолированным блоком в существующий цикл `GET /api/cron/model-d` (`*/10 * * * *` UTC). **Дополнительные расписания QStash создавать не требуется** — переиспользуются уже загруженные свечи BTC/ETH/SOL, а ошибка AI Pilot никогда не нарушает работу 6 существующих ботов.

Для изолированной проверки доступен защищённый эндпоинт `GET /api/cron/ai-pilot`.

## 4. Откат версии модели без потери истории

```bash
curl -X POST https://crypto-pilot-ai-beta.vercel.app/api/ai-pilot \
  -H "Authorization: Bearer $ADMIN_API_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"action":"rollback_model","targetVersion":"challenger-v1","reason":"Manual rollback"}'
```

## 5. Локальные проверки и быстрый офлайн-прогон

```bash
npx tsc --noEmit
npx next lint
npm test
ml_prediction/.venv/bin/pytest research/ai_pilot/tests -q
npm run build
npm run replay:bots -- --days=90
```
