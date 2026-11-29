# University Defense Questions & Answers (26 Questions)

---

### 1. What is Machine Learning?
- **Short Answer (EN):** Machine Learning is a branch of AI where algorithms learn patterns from historical data to make predictions on unseen data without being explicitly programmed with hard-coded rules.
- **Объяснение (RU):** Машинное обучение — это раздел искусственного интеллекта, в котором модели не получают жёстко заданные человеком формулы «если-то», а самостоятельно находят статистические закономерности в исторических данных и используют их для прогнозирования на новых, ранее не встречавшихся данных.

---

### 2. What is time-series forecasting?
- **Short Answer (EN):** Time-series forecasting predicts future values of a sequence based on chronologically ordered past observations, where temporal order and autocorrelation matter.
- **Объяснение (RU):** Прогнозирование временных рядов — это задача предсказания будущих значений (в нашем случае цены закрытия следующей 1-часовой свечи $P_{t+1}$) на основе упорядоченных во времени прошлых наблюдений, где важен строгий порядок событий и зависимость между соседними шагами.

---

### 3. What is an LSTM?
- **Short Answer (EN):** LSTM (Long Short-Term Memory) is a recurrent neural network architecture with gating mechanisms (forget, input, and output gates) designed to learn temporal dependencies across sequences.
- **Объяснение (RU):** LSTM (долгая краткосрочная память) — это разновидность рекуррентной нейронной сети (RNN) со специальными «вентилями» (forget, input, output gates), которые регулируют, какую информацию из предыдущих шагов последовательности (у нас — 24 часа истории) нужно запомнить, обновить или забыть.

---

### 4. Why use LSTM for cryptocurrency price prediction?
- **Short Answer (EN):** Because financial markets are sequential and may exhibit non-linear temporal patterns across multi-hour windows that simple linear models cannot capture.
- **Объяснение (RU):** Финансовые данные представляют собой временную последовательность, где важен контекст последних часов (волатильность, импульс, объём). В отличие от линейной регрессии, LSTM способна улавливать нелинейные временные зависимости сразу по окну из 24 последовательных свечей. При этом наш эксперимент честно проверяет, действительно ли это даёт преимущество перед простыми моделями.

---

### 5. What is overfitting?
- **Short Answer (EN):** Overfitting happens when a model memorizes random noise in the training data instead of learning generalizable patterns, leading to low training error but worse validation/test error.
- **Объяснение (RU):** Переобучение (overfitting) возникает, когда модель слишком точно подстраивается под случайный шум обучающей выборки вместо общих закономерностей. В наших экспериментах это проявилось сразу в двух местах: глубокие деревья Random Forest (`max_depth=14`) проигрывали неглубоким (`max_depth=6`), а у LSTM ошибка на обучающей выборке падала с каждой эпохой, тогда как на валидации она начинала расти уже после 1–2 эпох.

---

### 6. What is data leakage?
- **Short Answer (EN):** Data leakage occurs when future or target information accidentally enters the training features or preprocessing steps, producing artificially inflated accuracy that fails in production.
- **Объяснение (RU):** Утечка данных (data leakage) — это ошибка, при которой информация из будущего или из тестовой выборки попадает в обучение (например, при случайном перемешивании временного ряда, расчёте скользящего среднего с заглядыванием вперёд или обучении `StandardScaler` на всём датасете целиком). Мы полностью исключили утечку и проверили это модульными тестами.

---

### 7. Why did you use chronological splitting (70% / 15% / 15%) instead of random splitting?
- **Short Answer (EN):** Random splitting leaks future market conditions into training and breaks temporal structure; chronological splitting ensures models are trained strictly on the past and evaluated on unseen future periods.
- **Объяснение (RU):** При случайном перемешивании (`train_test_split(..., shuffle=True)`) соседние часы с почти одинаковой ценой и перекрывающимися индикаторами (EMA, RSI, лаги) попадают одновременно и в train, и в test. Хронологическое разбиение (70% Train = 6276 ч., 15% Val = 1344 ч., 15% Test = 1346 ч.) гарантирует честную проверку: модель обучается на прошлом и тестируется на будущем.

---

### 8. What is normalization (`StandardScaler`) and how did you prevent leakage with it?
- **Short Answer (EN):** Normalization scales features to zero mean and unit variance so optimization converges stably; we fit the `StandardScaler` exclusively on the training set and only call `.transform()` on validation and test sets.
- **Объяснение (RU):** Нормализация приводит признаки разных масштабов (например, цена BTC ~60 000\$ и RSI от 0 до 100) к среднему 0 и стандартному отклонению 1, что критически важно для градиентного спуска в LSTM и корректной работы линейных моделей. Чтобы избежать утечки, `scaler.fit()` вызывался **только** на обучающей выборке (`train_df`), а к `val_df` и `test_df` применялся только `scaler.transform()`.

---

### 9. What is MAE (Mean Absolute Error)?
- **Short Answer (EN):** MAE is the average absolute difference between predicted and actual prices in USD; it treats all error magnitudes linearly and is easy to interpret.
- **Объяснение (RU):** MAE (средняя абсолютная ошибка) показывает, на сколько долларов в среднем ошибается модель при прогнозе цены следующего часа: $\frac{1}{N}\sum |y_i - \hat{y}_i|$. Например, на тесте `BTCUSDT` MAE всех моделей составил около `$216.7–$217.4` (~0.30% от цены).

---

### 10. What is RMSE (Root Mean Squared Error)?
- **Short Answer (EN):** RMSE is the square root of the average squared error; because errors are squared before averaging, RMSE penalizes large outlier errors much more strongly than MAE.
- **Объяснение (RU):** RMSE (корень из среднеквадратичной ошибки) сильнее наказывает модель за редкие крупные промахи (резкие импульсы цены), так как ошибки возводятся в квадрат. Поэтому в наших результатах RMSE (`~$344.5–$346.3` для BTC и `~$13.00` для ETH) всегда выше, чем MAE (`~$216.7` и `~$7.99`).

---

### 11. What is Directional Accuracy and how is it calculated?
- **Short Answer (EN):** Directional Accuracy measures the percentage of steps where a model predicts a non-zero price movement that strictly matches the actual direction: `(y_pred - prev_close) * (y_true - prev_close) > 0`. For a zero-change baseline like Naive Persistence (`y_pred == prev_close`), directional accuracy is undefined (`N/A`).
- **Объяснение (RU):** Точность направления (Directional Accuracy) — это доля часов на тесте, в которых ненулевой прогноз движения цены совпадает по знаку с фактическим движением: $(\hat{P}_{t+1} - P_t)(P_{t+1} - P_t) > 0$. Для Naive Persistence всегда $\hat{P}_{t+1} - P_t = 0$, поэтому модель не даёт прогноза вверх/вниз и метрика честно помечается как `N/A (ΔP = 0)` (иначе случайная 1 плоская свеча из 1346 давала бы артефакт `0.07%`). Лучшие показатели: `51.49%` (Random Forest на BTC) и `51.71%` (Random Forest на ETH).

---

### 12. What is a learning rate?
- **Short Answer (EN):** The learning rate controls the step size of weight updates during gradient descent; too high causes instability, while too low slows convergence.
- **Объяснение (RU):** Скорость обучения (`learning_rate`) определяет размер шага при обновлении весов нейросети методом градиентного спуска (Adam). Мы сравнивали `0.0001`, `0.0005`, `0.001` и `0.002`: для `BTCUSDT` лучшим оказался `0.001` (при окне `12` часов), а для более волатильного `ETHUSDT` — более аккуратный шаг `0.0001`.

---

### 13. What is an epoch?
- **Short Answer (EN):** One epoch is one complete pass of the training algorithm through the entire training dataset.
- **Объяснение (RU):** Эпоха — это один полный проход нейросети через все обучающие последовательности (`train_df`). В нашем проекте максимум был задан равным `40` эпохам, но благодаря ранней остановке обучение фактически завершалось на `9–10` эпохе.

---

### 14. What is batch size?
- **Short Answer (EN):** Batch size is the number of training sequences processed together before updating the neural network weights once.
- **Объяснение (RU):** Размер батча (`batch_size`) — это количество последовательностей, по которым одновременно считается градиент перед одним шагом обновления весов. Мы сравнили `batch_size=32` и `64`: вариант `64` оказался и быстрее, и стабильнее на валидации для обоих активов.

---

### 15. What is dropout?
- **Short Answer (EN):** Dropout is a regularization technique that randomly zeros a fraction of neuron activations during training to prevent co-adaptation and reduce overfitting.
- **Объяснение (RU):** Dropout — это метод регуляризации, при котором во время обучения случайным образом «выключается» заданная доля нейронов (в нашем случае проверялись `0.1`, `0.2` и `0.3`). Это не даёт сети заучивать конкретные комбинации признаков на шуме. Оптимальным оказался `dropout = 0.2`.

---

### 16. What is early stopping?
- **Short Answer (EN):** Early stopping monitors validation loss after each epoch and stops training when validation error stops improving for a fixed patience, restoring the best checkpoint.
- **Объяснение (RU):** Ранняя остановка (`early stopping`) отслеживает ошибку `MSELoss` на валидационной выборке после каждой эпохи. Если валидационная ошибка не улучшается в течение `patience = 7` эпох (5 при поиске гиперпараметров), обучение останавливается и восстанавливаются веса лучшей эпохи (у нас это эпоха `2` для BTC и `3` для ETH).

---

### 17. How were the models optimized?
- **Short Answer (EN):** We ran 47 structured validation experiments per asset (9 for Linear Regression, 27 for Random Forest, and 11 for LSTM) and selected the configuration with the lowest validation MAE without ever touching the test set.
- **Объяснение (RU):** Мы провели по 47 реальных экспериментов на каждый актив (всего 94 прогона) строго на валидационной выборке: для Linear Regression перебирались наборы признаков и лаговые окна, для Random Forest — сетка $3\times3\times3$ (`n_estimators`, `max_depth`, `min_samples_leaf`), для LSTM — скрытые слои, `learning_rate` (`0.0001..0.002`), `batch_size`, длина окна и `dropout`. Все результаты сохранены в CSV/JSON.

---

### 18. Which model performed best?
- **Short Answer (EN):** On BTC/USDT, Random Forest won across MAE ($216.72), RMSE ($344.52), and Directional Accuracy (51.49%); on ETH/USDT, Naive Persistence had the lowest MAE ($7.9916), LSTM had the lowest RMSE ($13.0030), and Random Forest had the highest Directional Accuracy (51.71%).
- **Объяснение (RU):** На BTC безоговорочно победил **Random Forest** по всем трём метрикам: минимальная MAE (`$216.72`), минимальная RMSE (`$344.52`) и лучшая точность направления (`51.49%`), опередив и Naive Persistence (`$217.14`), и LSTM (`$217.53`). На ETH базовая модель чуть лучше по MAE (`$7.9916`), LSTM лучший по RMSE (`$13.0030`), а Random Forest лучший по направлению (`51.71%`). То, что более простая ансамблевая модель превзошла нейросеть LSTM — честный и показательный научный результат.

---

### 19. Why might LSTM perform close to or worse than simpler models on 1-hour crypto prices?
- **Short Answer (EN):** Short-horizon financial returns have a very low signal-to-noise ratio and approximate a random walk, so high-capacity neural networks easily overfit noise while simple persistence captures almost all predictable variance.
- **Объяснение (RU):** На часовом таймфрейме движения криптовалют близки к случайному блужданию (гипотеза эффективного рынка): доля предсказуемого сигнала очень мала относительно случайного рыночного шума. Сложные модели с тысячами параметров склонны переобучаться под шум обучающей выборки, поэтому простая модель инерции (`P_t`) или компактная регрессия оказываются очень сильными конкурентами.

---

### 20. What are the main limitations of this project?
- **Short Answer (EN):** It uses only historical OHLCV price/volume data from one exchange, targets a single 1-hour horizon, and does not account for trading fees, slippage, or sudden macro/news shocks.
- **Объяснение (RU):** Главные ограничения: 1) используются только исторические OHLCV-данные без стакана заявок, ончейн-метрик и новостей; 2) прогнозируется только горизонт $t+1$ (1 час); 3) точность направления ~51.5–51.7% недостаточна для прибыльной торговли после учёта комиссий и проскальзывания; 4) модели предназначены исключительно для исследования, а не для реальной торговли.

---

### 21. Why did you predict log-returns for Random Forest and LSTM instead of raw closing prices?
- **Short Answer (EN):** Decision trees cannot extrapolate outside the training price range, and neural networks struggle with non-stationary price drift; predicting stationary log-returns and reconstructing $\hat{P}_{t+1} = P_t \exp(\hat{r}_{t+1})$ solves both issues cleanly.
- **Объяснение (RU):** Деревья решений (Random Forest) физически не умеют предсказывать значения выше максимума или ниже минимума цены из обучающей выборки. Если на тесте цена вышла в новый диапазон, модель «упирается в потолок». Переход к стационарному лог-доходу $\ln(P_{t+1}/P_t)$ с последующим восстановлением цены $\hat{P}_{t+1} = P_t \cdot \exp(\hat{r}_{t+1})$ делает прогноз независимым от абсолютного уровня цены.

---

### 22. Why is the Naive Persistence baseline so important in financial ML?
- **Short Answer (EN):** Because consecutive prices are highly autocorrelated ($R^2 \approx 0.999$), plotting actual vs predicted prices can look impressive even for a trivial model; comparing against Naive Persistence reveals whether the ML model adds true value beyond `P(t)`.
- **Объяснение (RU):** На графике «факт против прогноза» любая модель, повторяющая вчерашнюю цену, выглядит визуально почти идеально из-за сильной автокорреляции цены. Без Naive Persistence легко обмануться высоким $R^2$. Сравнение с наивным прогнозом сразу показывает реальную статистическую ценность ML-модели.

---

### 23. How did you ensure a fair comparison between LSTM (24h window) and tabular models?
- **Short Answer (EN):** For validation and test splits, we prepended the trailing `sequence_length - 1` historical rows from the immediately preceding split as purely past context so all four models were scored on the exact same 1,346 test timestamps.
- **Объяснение (RU):** Чтобы LSTM не терял первые 23 свечи тестового периода при формировании 24-часовых окон, мы подставляли в начало каждого тестового окна последние `sequence_length - 1` прошлых строк из конца валидационной выборки (без утечки из будущего). В результате все 4 модели оцениваются ровно на одних и тех же `1,346` часах.

---

### 24. Why did shallow Random Forest trees (`max_depth=6`) beat deeper trees (`max_depth=14`)?
- **Short Answer (EN):** Deeper trees memorize specific historical candle combinations that do not repeat, whereas limiting depth and requiring at least 5–10 samples per leaf smooths out noise.
- **Объяснение (RU):** При `max_depth=14` деревья дробят пространство признаков на слишком мелкие листья, запоминая случайные флуктуации прошлого. Ограничение глубины до `6` и `min_samples_leaf=5..10` работает как регуляризация, снижая дисперсию прогноза.

---

### 25. Why did Linear Regression with `lags_only` (4 features) beat the `full` 39-feature set on validation MAE?
- **Short Answer (EN):** Many technical indicators are collinear transformations of recent prices; in Ordinary Least Squares without L2 regularization, adding 35 noisy correlated features increases coefficient variance on unseen data.
- **Объяснение (RU):** Многие технические индикаторы (SMA, EMA, MACD, лаги) сильно коррелируют между собой (мультиколлинеарность). В обычной линейной регрессии без регуляризации добавление 35 лишних шумовых признаков увеличивает разброс весов и ухудшает ошибку на валидации.

---

### 26. How is this ML module separated from CryptoPilot AI's live trading logic?
- **Short Answer (EN):** All ML code, data, and checkpoints live independently under `ml_prediction/`, and the Next.js `ML Lab` tab only reads research outputs and runs read-only inference without touching Model D, V1–V3, or paper order execution.
- **Объяснение (RU):** Весь ML-код изолирован в отдельной директории `ml_prediction/`. Вкладка `ML Lab` в интерфейсе лишь отображает исследовательские метрики, графики и прогноз $t+1$ с явной дисклеймер-меткой, никак не вмешиваясь в алгоритмы `Model D`, `V1–V3` или исполнение заявок.
