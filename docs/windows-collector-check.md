# Ручная проверка сборщика на Windows

Ручная Windows-проверка **отложена пользователем**. Ниже сохранены команды для её будущего
выполнения; успешная кросс-компиляция не означает проверку Windows runtime или обмена между ПК.

Java-сервер этапа 3 уже реализует настоящий `/api/v1` и файловую H2. Для него использовать
следующий раздел. Отдельный тестовый приёмник на порту 18081 остаётся вспомогательным стендом
для изоляции проблем сборщика: он хранит регистрацию/дедупликацию только в памяти, JSONL —
журнал испытания. Браузерный мониторинг относится к этапу 4.

## Проверка с настоящим сервером (этап 3)

На ноутбуке из корня проекта узнать IPv4 через `ip -4 -brief address show scope global`.
В примере заменить `192.168.1.10` адресом Wi-Fi/Ethernet ноутбука. Использовать отдельный каталог
проверки, не рабочую БД пользователя. Готовый JAR находится в `server/build/libs/lanmeter-server.jar`;
если его нет, собрать через Java 21/Gradle по README.

```bash
export JAVA_HOME=/usr/lib/jvm/jdk-21.0.12
mkdir -p /tmp/lanmeter-windows-server-check/data
LANMETER_BIND_ADDRESS=192.168.1.10 LANMETER_PORT=8080 \
  LANMETER_DB_URL=jdbc:h2:file:/tmp/lanmeter-windows-server-check/data/lanmeter \
  "$JAVA_HOME/bin/java" -jar server/build/libs/lanmeter-server.jar
```

Скопировать готовый `.exe` в `C:\LANmeter`, как описано ниже, и открыть обычный PowerShell:

```powershell
Set-Location C:\LANmeter
$LaptopIP = '192.168.1.10'
Test-NetConnection -ComputerName $LaptopIP -Port 8080
$StateFile = Join-Path $env:APPDATA 'LANmeter\node-id'
.\collector-windows-amd64.exe --server "http://${LaptopIP}:8080" --interval 5s --state-file $StateFile 2>&1 | Tee-Object -FilePath .\collector-windows-server.log -Append
```

Дождаться нескольких строк `снимок принят`; пока сборщик работает, в другом PowerShell:

```powershell
$LaptopIP = '192.168.1.10'
$StateFile = Join-Path $env:APPDATA 'LANmeter\node-id'
$NodeID = (Get-Content $StateFile).Trim()
Invoke-RestMethod "http://${LaptopIP}:8080/api/v1/nodes" | ConvertTo-Json -Depth 20
Invoke-RestMethod "http://${LaptopIP}:8080/api/v1/nodes/$NodeID" | ConvertTo-Json -Depth 20
$From = (Get-Date).ToUniversalTime().AddMinutes(-10).ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'")
$To = (Get-Date).ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'")
Invoke-RestMethod "http://${LaptopIP}:8080/api/v1/nodes/$NodeID/measurements?from=$From&to=$To&limit=100" | ConvertTo-Json -Depth 20
```

В списке/состоянии ожидаются Windows hostname, UUID файла, `freshness: fresh` и актуальный
`latest`; в истории — несколько измерений с серверным receivedAt. Сравнение CPU/RAM/томов
описано ниже, включая допустимые null. Это чтение настоящей БД, без Python-приёмника.

Остановить сервер Ctrl+C на ноутбуке, оставить сборщик работающим 12–15 секунд, затем
запустить ту же команду сервера с **той же БД**. Отправка должна восстановиться, registeredAt
и старые элементы истории — сохраниться. При сохранённой БД повторный PUT не обязателен:
сервер уже знает узел. UUID при перезапуске сборщика тоже сохраняется.
Остановить сборщик Ctrl+C, через 30+ секунд состояние должно стать stale, сохранив latest.
После проверки остановить сервер Ctrl+C. Не запускать одновременно два сборщика с одним
state-file. Для диагностики firewall ниже заменять тестовый порт 18081 на 8080.

При проблемах с настоящим сервером сохранить `collector-windows-server.log`, вывод
`Test-NetConnection`, JSON ответов API, команды запуска и лог Java. Не заменять рабочую БД
тестовой и не удалять её для устранения ошибки. H2-файл для первичной диагностики присылать не требуется.

## Изолированная проверка с тестовым приёмником

Следующие два подраздела относятся к порту 18081. Проверки метрик и идентичности ниже
подходят обоим вариантам.

### На Linux-ноутбуке

Открыть терминал в корне проекта. Узнать LAN IPv4:

```bash
ip -4 -brief address show scope global
```

Выбрать адрес интерфейса Wi-Fi/Ethernet, через который Windows-ПК подключён к той же сети.
Например, для `wlp... UP 192.168.1.10/24` нужен `192.168.1.10`, без `/24`.
Не использовать `127.0.0.1`, адрес виртуального интерфейса или адрес Windows-ПК.

Если venv проверки контракта ещё не подготовлен:

```bash
python3 -m venv /tmp/lanmeter-contract-venv
/tmp/lanmeter-contract-venv/bin/python -m pip install -r docs/tools/requirements.txt
```

Go и сборка приёмника не нужны: его исходник — `docs/tools/test_receiver.py`.
Запустить его с явной привязкой к выбранному интерфейсу (заменить пример IP):

```bash
mkdir -p /tmp/lanmeter-windows-check
/tmp/lanmeter-contract-venv/bin/python docs/tools/test_receiver.py \
  --bind 192.168.1.10 --port 18081 \
  --output /tmp/lanmeter-windows-check/received.jsonl
```

Во время разработки уже подготовленный venv может находиться в
`/tmp/lanmeter-tools/contract-venv`; тогда заменить путь Python в командах.
Приёмник напечатает `TEST ONLY receiver http://192.168.1.10:18081`.
Он проверяет JSON по текущему OpenAPI и межполевым правилам, отвергая неверные снимки с HTTP 400.
`received.jsonl` дополняется; для отдельного испытания выбрать новый каталог.

### На Windows-ПК

Скопировать **готовый** `collector/bin/collector-windows-amd64.exe` с ноутбука, например
через флешку или общую папку, в `C:\LANmeter`. Go, Git и исходники на Windows не требуются.
Файл `node-id` с ноутбука не копировать: каждому узлу нужен собственный UUID.
Не запускать одновременно два сборщика с одним state-file.

Открыть обычный PowerShell (права администратора сборщику не нужны):

```powershell
Set-Location C:\LANmeter
.\collector-windows-amd64.exe --version
.\collector-windows-amd64.exe --check-host
$LaptopIP = '192.168.1.10' # заменить LAN IPv4 ноутбука
Test-NetConnection -ComputerName $LaptopIP -Port 18081
$StateFile = Join-Path $env:APPDATA 'LANmeter\node-id'
.\collector-windows-amd64.exe --server "http://${LaptopIP}:18081" --interval 5s --state-file $StateFile 2>&1 | Tee-Object -FilePath .\collector-windows.log -Append
```

Первые команды должны показать версию `0.2.0` и сведения об ОС. У `Test-NetConnection`
ожидается `TcpTestSucceeded: True`. В запуске сборщика не добавлять путь `/api` к `--server`.
Параметр `--state-file` выше совпадает с обычным Windows-путём по умолчанию; каталог создаётся
автоматически. Сохранить его и не удалять между перезапусками. Файл создаётся целиком через
атомарную публикацию без замены существующего; нужны файловая система с hard links (обычно NTFS)
и доступная для записи папка профиля с её обычными ограничениями доступа. При ошибке прав,
неподдерживаемой файловой системе или повреждении UUID сборщик завершится с явной ошибкой.

После регистрации лог покажет `узел зарегистрирован: <nodeId>`, затем после первого полного
интервала — `снимок принят: measurementId=... measuredAt=...`. Подождать 20–30 секунд:
должно быть несколько снимков с разными `measurementId`. На ноутбуке будут строки JSON:

- `method: "PUT"`, `status: 200`, тот же `nodeId`, сведения Windows, hostname и число CPU;
- `method: "POST"`, `status: 201`, payload с UTC `measuredAt`, CPU-интервалом около 5000 ms,
  RAM и списком локальных постоянных томов. Повтор уже принятого снимка получает 200.

Остановить сборщик **Ctrl+C** в его терминале. Ожидается `остановлен`, затем приглашение
PowerShell; штатный код завершения 0. Для проверки файла и перезапуска:

```powershell
Get-Content $StateFile
.\collector-windows-amd64.exe --server "http://${LaptopIP}:18081" --interval 5s --state-file $StateFile 2>&1 | Tee-Object -FilePath .\collector-windows.log -Append
```

`nodeId` в обоих запусках и в JSON должен совпадать, а ID новых измерений — отличаться.
Переименование компьютера/IP не меняет этот файл. При повреждении файла не удалять его ради
устранения ошибки: сначала сохранить файл и диагностику, иначе будет создан другой узел.

## Проверка правдоподобия метрик

Открыть «Диспетчер задач → Производительность». На спокойном компьютере сравнить несколько
последовательных интервалов, учитывая, что Task Manager обновляется чаще и CPU-снимок — среднее
за 5 секунд. Небольшие расхождения нормальны; одного сравнения недостаточно для оценки точности.
Не запускать стресс-тесты. При обычном открытии приложения ожидается соответствующее изменение CPU/RAM.

В другом окне PowerShell можно прочитать сведения ОС:

```powershell
hostname
Get-CimInstance Win32_ComputerSystem | Select-Object NumberOfLogicalProcessors, TotalPhysicalMemory
Get-CimInstance Win32_OperatingSystem | Select-Object Caption, Version, TotalVisibleMemorySize, FreePhysicalMemory
Get-Volume | Format-Table DriveLetter, Path, FileSystemType, Size, SizeRemaining
```

`TotalVisibleMemorySize`/`FreePhysicalMemory` измеряются в KiB: умножить на 1024 для сравнения
с JSON. `FreePhysicalMemory` — ориентир для доступной RAM, а не для буквально свободных страниц.
На Windows `memory.freeBytes` намеренно `null`: gopsutil не различает free и available.
`memory.availableBytes` нужно сопоставлять с доступной памятью, не с полем «Свободно».
Разница общей установленной и видимой памяти может объясняться аппаратным резервом.

Для дисков ожидаются только локальные постоянные тома; сетевые, съёмные, CD-ROM и RAM-диски
исключены. `freeBytes` — все свободные байты, `availableBytes` — доступные учётной записи;
при квотах эти числа могут различаться. `Get-Volume SizeRemaining` — ориентир для свободного
места всего тома; права и квоты при сравнении учитывать отдельно. В текущей реализации Windows
`totalBytes` тома всегда `null`: `GetDiskFreeSpaceEx` возвращает общую ёмкость с учётом квоты,
и выдавать её за ёмкость всего тома нельзя. Это известное ограничение, а не 0 и не ошибка JSON.
Ошибки чтения отдельного тома оставляют его счётчики `null`; недоступное перечисление — весь
`filesystems: null`; `[]` означает отсутствие подходящих томов. Физические диски и тома не взаимозаменяемы.

## Разрыв связи и восстановление

Оставить сборщик работающим, а на ноутбуке остановить тестовый приёмник **Ctrl+C**.
Подождать 12–15 секунд. В PowerShell ожидаются `временная ошибка отправки` и
`окно отправки истекло; снимок отброшен, очереди нет`. Повторы идут с паузой, прежний снимок
не копится в очереди. Запустить на ноутбуке ту же команду приёмника с теми же IP/портом/JSONL.
После следующего POST новый приёмник вернёт 404, потому что забыл регистрацию; сборщик
повторит PUT и доставит текущий снимок. Лог снова покажет регистрацию и принятые снимки.
Во время повторов одного снимка `measurementId` не меняется. Старые отброшенные снимки не досылаются.
Постоянные ошибки 4xx (кроме POST 404) останавливают сборщик с кодом 1 и диагностикой.

Завершить сборщик и приёмник Ctrl+C. Проверить журнал на ноутбуке:

```bash
/tmp/lanmeter-contract-venv/bin/python docs/tools/check_contract.py \
  --received-jsonl /tmp/lanmeter-windows-check/received.jsonl
```

## Если соединение не проходит

Проверить IP, Wi-Fi/Ethernet одной LAN, отсутствие изоляции клиентов точки доступа,
точную привязку приёмника и его процесс. На ноутбуке `ss -ltn 'sport = :18081'` должен показывать
выбранный LAN IP и порт. Сначала сохранить результат `Test-NetConnection` и текст ошибки.

Не отключать firewall. Только если диагностика подтверждает блокировку входящего TCP на
ноутбуке и там уже используется UFW, пользователь может временно разрешить **один адрес Windows**:

```bash
sudo ufw allow from 192.168.1.20 to 192.168.1.10 port 18081 proto tcp
# После испытания удалить именно это правило:
sudo ufw delete allow from 192.168.1.20 to 192.168.1.10 port 18081 proto tcp
```

Оба адреса заменить своими; для другого firewall это не готовая команда. Сборщик и приёмник
сами правила не меняют. Не открывать порт для всего Интернета.

При проблемах прислать `collector-windows.log`, версию Windows и сборщика,
вывод `--check-host`, `Test-NetConnection`, команды запуска обоих процессов (с IP/портом),
`received.jsonl` и ошибки приёмника/проверки контракта. Указать, какие значения расходятся с ОС,
время сравнения, наличие квот и способ подключения. UUID не секрет, но журнал содержит имя
компьютера и пути томов: при необходимости убрать личные части перед передачей.
Windows runtime-проверка ожидается от пользователя; кросс-компиляция на Linux её не заменяет.
