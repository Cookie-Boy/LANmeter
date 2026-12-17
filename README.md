# LANmeter

Мониторинг вычислительных ресурсов в локальной сети.

Этап 3 «Сервер мониторинга» реализован: регистрация узлов, транзакционный приём,
дедупликация, текущее состояние, свежесть, история и очистка в файловой H2.
Готовый сборщик отправляет реальные метрики серверу. React пока содержит стартовую страницу:
браузерный мониторинг — этап 4. Ручная Windows-проверка отложена пользователем; она не блокирует сервер.

## Документы

- [Архитектура, требования и решения](docs/architecture.md).
- [OpenAPI 3.1 — источник контракта](docs/openapi.yaml), [JSON-примеры](docs/examples/).
  Реализованы `/api/health` и операции `/api/v1`.
- [Ручная проверка готового Windows-сборщика](docs/windows-collector-check.md), включая LAN-приёмник.
- [Словарь](GLOSSARY.md).
- [Передача контекста и выполненные проверки](docs/handoff.md) — читать перед следующим этапом.

## Среда сборки

- Go **1.27.5**, для двух самостоятельных бинарников Windows/Linux amd64.
- JDK **21**, переменная `JAVA_HOME` должна указывать на этот JDK. Gradle отдельно не нужен:
  Wrapper **9.9.4**, включая JAR и SHA-256 дистрибутива, находится в `server/`.
- Node.js **22.13+ ветки 22** либо **24**, Corepack и Yarn **4.19.0** через `corepack yarn`.
  Глобальная установка Yarn и `corepack enable` не нужны. Если в поставке Node нет Corepack,
  его нужно установить отдельно по [инструкции Yarn](https://yarnpkg.com/corepack).
- Python **3.10+** с venv/pip нужен только для проверки контракта.

Первая сборка требует сети для загрузки зависимостей. Прямые версии и lock-файлы находятся
рядом с компонентами. Следующие команды рассчитаны на Bash/Linux, выполняются из корня проекта.
Внешние установки в систему и изменение системных настроек для проекта не требуются.

## Сборщик метрик

```bash
cd collector
export GOFLAGS=-buildvcs=false GOVCS='*:off' GOPROXY=https://proxy.golang.org
go mod download
go test ./...
go vet ./...
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -o bin/collector-linux-amd64 ./cmd/collector
CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath -o bin/collector-windows-amd64.exe ./cmd/collector
./bin/collector-linux-amd64 --help
./bin/collector-linux-amd64 --check-host
# После запуска сервера из следующего раздела:
./bin/collector-linux-amd64 --server http://127.0.0.1:8080
```

Обычный запуск работает до Ctrl+C. UUID сохраняется в `<UserConfigDir>/LANmeter/node-id`
(можно задать `--state-file`). Повреждение/недоступность файла — ошибка запуска, без смены UUID.
Первый снимок — после полного интервала (по умолчанию 10 s, допустимо 5–300 s).
HTTP-таймаут 5 s; снимок повторяется с прежним ID только до следующего интервала, без очереди.
Постоянные 4xx завершают сборщик; POST 404 вызывает повторную регистрацию.
`--check-host` проверяет чтение сведений об ОС без создания идентичности и отправки.

Готовые файлы: [Linux amd64](collector/bin/collector-linux-amd64) и
[Windows amd64](collector/bin/collector-windows-amd64.exe). Go на целевых узлах не требуется.
Windows-бинарник кросс-скомпилирован; запуск на ПК ещё должен проверить пользователь по
[инструкции](docs/windows-collector-check.md). В Windows RAM free и общая ёмкость тома передаются
как `null`, если корректный независимый счётчик отсутствует; available/free не смешиваются.

Для отдельной проверки сборщика сохранён вспомогательный **тестовый** приёмник.
Он независим от настоящего Java-сервера. Из корня проекта после подготовки Python venv:

```bash
/tmp/lanmeter-contract-venv/bin/python docs/tools/test_receiver.py \
  --bind 127.0.0.1 --port 18081 --output /tmp/lanmeter-received.jsonl
# В другом терминале:
collector/bin/collector-linux-amd64 --server http://127.0.0.1:18081 --interval 5s
```

Приёмник валидирует фактические payload по OpenAPI и сохраняет JSONL. Его регистрация и
дедупликация временные; это вспомогательный стенд, без БД и web. Оба процесса остановить Ctrl+C.
Для LAN привязку заменить на конкретный IPv4 ноутбука; подробности в Windows-инструкции.
Воспроизводимая ограниченная Linux-проверка готового бинарника, перезапуска и восстановления:

```bash
/tmp/lanmeter-contract-venv/bin/python docs/tools/smoke_collector.py --output /tmp/lanmeter-new-smoke
/tmp/lanmeter-contract-venv/bin/python docs/tools/check_contract.py \
  --received-jsonl /tmp/lanmeter-new-smoke/received.jsonl
```

Каталог smoke-проверки должен быть новым; все дочерние процессы завершаются автоматически.
Для проверки Go-снимка по контракту: создать временный каталог, выполнить
`LANMETER_CONTRACT_OUTPUT=/tmp/lanmeter-generated go test -count=1 ./internal/metrics` из `collector/`,
затем `check_contract.py --generated-dir /tmp/lanmeter-generated` из корня тем же Python.

## Сервер

Из корня проекта (путь JDK заменить, если он установлен в другом месте):

```bash
export JAVA_HOME=/usr/lib/jvm/jdk-21.0.12
cd server
./gradlew --no-daemon build
"$JAVA_HOME/bin/java" -jar build/libs/lanmeter-server.jar
```

Сервер слушает `127.0.0.1:8080`, создаёт/открывает `server/data/lanmeter.mv.db` при запуске
из `server/`. Миграция V1 выполняется при первом открытии БД; обычный перезапуск сохраняет
узлы и историю. Один файл H2 обслуживает один процесс сервера. Для остановки — Ctrl+C.
Не удалять БД между запусками. `GET /api/health` сохраняет прежний диагностический ответ
с `stage: foundation`; готовность мониторинга проверяется операциями `/api/v1`.

В другом терминале из корня проекта:

```bash
collector/bin/collector-linux-amd64 --server http://127.0.0.1:8080 --interval 5s
# Ещё в одном терминале:
curl http://127.0.0.1:8080/api/v1/nodes
```

После полного интервала список покажет узел с `latest` и `freshness: fresh`.
Работают следующие операции; точные структуры и ошибки — в OpenAPI:

| Метод и путь | Поведение |
| --- | --- |
| `PUT /api/v1/nodes/{nodeId}` | Upsert сведений, 200 NodeDetail; registeredAt сохраняется |
| `POST /api/v1/nodes/{nodeId}/measurements` | 201 Receipt после транзакции; точный повтор — 200 с исходным receivedAt; конфликт — 409 |
| `GET /api/v1/nodes` | NodeList, сортировка nodeId, единый evaluatedAt |
| `GET /api/v1/nodes/{nodeId}` | NodeDetail, no_data/fresh/stale, последний снимок |
| `GET /api/v1/nodes/{nodeId}/measurements` | History, фильтр receivedAt, обязательные from/to UTC, окно <=24h |

Пример истории (подставить UUID из лога сборщика или списка):

```bash
NODE_ID='uuid-из-лога'
curl --get "http://127.0.0.1:8080/api/v1/nodes/$NODE_ID/measurements" \
  --data-urlencode "from=$(date -u -d '1 hour ago' +%Y-%m-%dT%H:%M:%SZ)" \
  --data-urlencode "to=$(date -u +%Y-%m-%dT%H:%M:%SZ)" --data-urlencode 'limit=100'
```

`from` включительно, `to` исключительно. `limit` по умолчанию 100, допустимо 1–1000.
Сортировка receivedAt ASC, затем measurementId ASC. Для следующей страницы передать nextCursor
как `cursor`, сохранив узел/from/to/limit. nextCursor=null означает конец. Cursor после удаления
его опорного снимка очисткой возвращает 400; начать чтение заново. Данные не фиксируются между
страницами: новые измерения внутри окна могут попасть в последующие страницы.

Для LAN явно привязать сервер к IPv4 ноутбука, например:

```bash
LANMETER_BIND_ADDRESS=192.168.1.10 "$JAVA_HOME/bin/java" -jar build/libs/lanmeter-server.jar
```

В сборщике другого узла использовать `--server http://192.168.1.10:8080`.
На ноутбуке сервер и локальный сборщик могут продолжать общаться через LAN-адрес либо,
при привязке `0.0.0.0`, через loopback. Указанная конкретная LAN-привязка не слушает loopback.
Доверенная LAN, обычный HTTP, без авторизации; правила firewall автоматически не меняются.

| Переменная | По умолчанию и ограничения |
| --- | --- |
| `LANMETER_BIND_ADDRESS`, `LANMETER_PORT` | `127.0.0.1`, `8080` |
| `LANMETER_DB_URL` | `jdbc:h2:file:./data/lanmeter`, путь относительно текущего каталога |
| `LANMETER_DB_USER`, `LANMETER_DB_PASSWORD` | `sa`, пустой пароль; H2 console не включена |
| `LANMETER_STALE_AFTER_SECONDS` | 30, 1–31536000; выбрать не меньше 3 максимальных интервалов сборщиков |
| `LANMETER_RETENTION_DAYS` | 7, 1–36500 суток |
| `LANMETER_CLEANUP_INTERVAL_MS` | 3600000, 1000–86400000; первый запуск очистки через этот интервал после старта, затем fixed delay |

Свежесть считается по серверному времени приёма новых измерений; ровно на пороге — fresh.
PUT и повтор POST её не обновляют. Очистка удаляет снимки строго старше срока, сохраняя
последний каждого узла даже устаревшим; тома удаляются каскадно в той же транзакции.
Повтор уже удалённого ID принимается заново. Изменяемые часы узла не влияют на порядок истории.

Воспроизводимая проверка **готового JAR**, файловой H2, настоящего сборщика и перезапуска
из корня проекта (новый каталог, без пользовательских данных):

```bash
JAVA_HOME=/usr/lib/jvm/jdk-21.0.12 /tmp/lanmeter-contract-venv/bin/python \
  docs/tools/smoke_server.py --output /tmp/lanmeter-server-new-smoke
/tmp/lanmeter-contract-venv/bin/python docs/tools/check_contract.py \
  --responses-jsonl /tmp/lanmeter-server-new-smoke/responses.jsonl
```

Smoke останавливает все дочерние процессы и сохраняет API-ответы, логи и summary.json.
Windows runtime и межмашинный обмен ещё не проверены; [инструкция](docs/windows-collector-check.md)
содержит отдельные варианты для настоящего сервера и вспомогательного приёмника.

## Интерфейс

```bash
cd web
corepack yarn install --immutable
corepack yarn dev
```

Открыть [http://127.0.0.1:5173](http://127.0.0.1:5173). Vite проксирует `/api` на локальный
сервер; страница ещё не запрашивает телеметрию (этап 4). Проверка типов и production-сборка:

```bash
corepack yarn typecheck
corepack yarn build
corepack yarn preview --host 127.0.0.1
```

Для единого адреса сначала собрать `web/`, затем из `server/`:

```bash
./gradlew --no-daemon clean build -PincludeWeb=true
"$JAVA_HOME/bin/java" -jar build/libs/lanmeter-server.jar
```

Страница и API будут доступны по [http://127.0.0.1:8080](http://127.0.0.1:8080).
Для LAN используйте параметр привязки выше и IP ноутбука. Frontend копируется только в
результат сборки; `src/main/resources` остаётся исходным. `web/dist/index.html` должен
существовать, иначе сборка с `includeWeb` завершится понятной ошибкой. Node на сервере
для запуска готового JAR не нужен.

## Проверка контракта

Из корня проекта:

```bash
python3 -m venv /tmp/lanmeter-contract-venv
/tmp/lanmeter-contract-venv/bin/python -m pip install -r docs/tools/requirements.txt
/tmp/lanmeter-contract-venv/bin/python docs/tools/check_contract.py
```

Проверяются структура OpenAPI, JSON-примеры, диапазоны, null, межполевые ограничения,
свежесть и отклонение некорректных измерений. `--received-jsonl` проверяет реальные payload
тестового приёмника; `--responses-jsonl` — ответы production API. Серверные HTTP/БД сценарии
дополнительно выполняются в Gradle test с управляемыми часами.
