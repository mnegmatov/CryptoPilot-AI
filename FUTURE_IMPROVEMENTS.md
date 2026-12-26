# FUTURE_IMPROVEMENTS.md — Направления дальнейшего развития

1. **[DONE] Внутрибарный 15m replay для контроля стопов AI Pilot:** в `engine.ts` и крон-эндпоинтах добавлена проверка пост-входных 15m экстремумов с gap-aware исполнением стоп-лосса.
2. **Ежеквартальное переобучение в режиме Challenger:** автоматический оффлайн-пайплайн на GitHub Actions с экспортом нового `challenger-v2.json` и минимум 60-дневным теневым наблюдением до допуска в Champion.
3. **Расширенный контроль портфельной корреляции:** полноценная матрица ковариаций доходностей по всем 6–13 активам для динамического контроля совокупной беты к BTC и ETH.
4. **[DONE] Отображение реального funding rate в live AI Pilot:** актуальный `fundingRatePct` фиксируется в телеметрии каждого актива и учитывается каждые 8 часов.
5. **[DONE] Распределённый rate limiting через Upstash Redis:** добавлен `rateLimitDistributed` с автоматическим fallback на in-memory лимитер, подключённый ко всем 6 основным API-роутам.
6. **[DONE] GitHub Actions CI:** добавлен `.github/workflows/ci.yml` для автоматического запуска `tsc`, `eslint`, `vitest` и `next build` на каждый push/PR в `main`.
7. **[DONE] Исторические кривые доходности по всем 7 ботам:** добавлено хранилище снимков `cryptopilot:comparison:equity-history:v1` и интерактивный график `ComparisonEquityChart` на вкладке «Сравнение» с фильтрами периодов.
8. **[IN PROGRESS — Testnet готов] Инфраструктура исполнения:** добавлен изолированный слой `src/core/execution/` с адаптером Binance Spot Testnet (HMAC-SHA256, `clientOrderId`, `STOP_LOSS_LIMIT`, сверка позиций), при этом `EXECUTION_MODE=live` жёстко заблокирован до подтверждённого преимущества на forward-тесте.
