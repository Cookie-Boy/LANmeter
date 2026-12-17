# LANmeter

Мониторинг вычислительных ресурсов в локальной сети.

Этап 1 «Основа проекта и контракт данных» готов. Есть каркасы сборщика Go, сервера Spring Boot
и интерфейса React. Реализован `GET /api/health`; регистрация, отправка измерений, их приём,
история и анализ ещё не реализованы. Страница явно показывает отсутствие подключения данных.

## Документы

- [Архитектура, требования и решения](docs/architecture.md).
- [OpenAPI 3.1 — источник контракта](docs/openapi.yaml), [JSON-примеры](docs/examples/).
  В контракте только `/api/health` работает сейчас; `/api/v1` предназначен для этапа 3.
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
go mod download
go test ./...
go vet ./...
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -o bin/collector-linux-amd64 ./cmd/collector
CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath -o bin/collector-windows-amd64.exe ./cmd/collector
./bin/collector-linux-amd64 --help
./bin/collector-linux-amd64 --check-host
./bin/collector-linux-amd64 --server http://192.168.1.10:8080
```

Последняя команда сейчас проверяет параметры и завершает работу с сообщением о каркасе.
Она не отправляет HTTP и не создаёт UUID. `--check-host` проверяет чтение сведений об ОС через
gopsutil. Проект постоянного UUID, интервалов и повторов описан в архитектуре.
На Windows запускать `collector-windows-amd64.exe --help` и `--check-host` из PowerShell.
Go на целевых узлах не требуется. Запуск на Windows ещё предстоит проверить на настоящем ПК.

## Сервер

```bash
cd server
./gradlew --no-daemon build
java -jar build/libs/lanmeter-server.jar
```

В другом терминале: `curl http://127.0.0.1:8080/api/health`.
Ответ: `{"application":"LANmeter","status":"UP","stage":"foundation"}`.
Он подтверждает ответ HTTP-процесса; не является проверкой готовности БД или мониторинга.
Неизвестные API (в том числе `/api/v1/nodes`) сейчас возвращают 404.

По умолчанию сервер слушает `127.0.0.1:8080`. Для доступа из LAN:

```bash
LANMETER_BIND_ADDRESS=0.0.0.0 java -jar build/libs/lanmeter-server.jar
```

`LANMETER_PORT` меняет порт. H2 использует `./data/lanmeter` относительно текущего каталога;
при запуске из `server/` это `server/data/`. URL можно заменить через `LANMETER_DB_URL`,
учётные данные — `LANMETER_DB_USER` и `LANMETER_DB_PASSWORD`. Таблицы мониторинга пока не создаются.
Остановить сервер: Ctrl+C. Для запуска сервера на Windows есть `gradlew.bat`.

## Интерфейс

```bash
cd web
corepack yarn install --immutable
corepack yarn dev
```

Открыть [http://127.0.0.1:5173](http://127.0.0.1:5173). Vite проксирует `/api` на локальный
сервер; пока страница не запрашивает телеметрию. Проверка типов и production-сборка:

```bash
corepack yarn typecheck
corepack yarn build
corepack yarn preview --host 127.0.0.1
```

Для единого адреса сначала собрать `web/`, затем из `server/`:

```bash
./gradlew --no-daemon clean build -PincludeWeb=true
java -jar build/libs/lanmeter-server.jar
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
свежесть и отклонение некорректных измерений. Это проверка спецификации; реализация будущего API
должна будет отдельно пройти эти же сценарии.
