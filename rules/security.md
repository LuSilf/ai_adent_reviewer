# Конвенции: безопасность

Правила минимальной защиты от типовых классов уязвимостей.

## Правило 1: hardcoded secrets запрещены

- **Когда**: в коде встречается строка-литерал, выглядящая как секрет (token, password, api-key, JWT, AWS key, private key).
- **Правило**: секреты — только через env / secrets manager / Vault. В коде остаётся `System.getenv("X")` или DI-injected `@Value("\${...}")`.
- **Почему**: hardcoded секрет попадает в git history навечно — даже если убрать в следующем коммите, он остаётся в reflog/origin. Ротация секрета обязательна, как только секрет утёк в репо.
- **Триггеры**: имя переменной содержит `password`, `token`, `secret`, `key`, `api_key`; значение похоже на base64/hex длиннее 16 символов; формат `eyJ...` (JWT), `AKIA...` (AWS), `ghp_...` (GitHub PAT), `sk-...` (OpenAI).

## Правило 2: SQL — параметризированные запросы, не конкатенация

- **Когда**: формирование SQL-строки через `+`, `String.format`, шаблоны с подстановкой переменных.
- **Правило**: только prepared statements / named parameters / ORM-методы. Никакой конкатенации с пользовательским вводом.
- **Почему**: SQL injection — самый старый и самый дешёвый способ компрометации БД. Любая строка, склеенная из user input + SQL, потенциально уязвима, даже если «там только числа».
- **Антипаттерн**: `"SELECT * FROM users WHERE id = $userId"` (Kotlin string template) — если `userId` пришёл из request'а.

## Правило 3: пользовательский ввод в HTML/shell/path — экранируется или валидируется

- **Когда**: значение из request'а попадает в HTML-вывод / выполнение shell-команды / путь к файлу.
- **Правило**:
  - HTML — экранирование через template-engine (Thymeleaf / Freemarker / etc), не ручная конкатенация.
  - Shell — параметризированный exec (`ProcessBuilder` с `List<String>`), не shell-string concat.
  - Path — нормализация и проверка `path.normalize().startsWith(allowedRoot)` против path traversal (`../../etc/passwd`).

## Правило 4: лог не содержит секретов и PII

- **Когда**: вызов logger'а.
- **Правило**: запрещено логировать password / token / api-key / authorization header / номер карты / СНИЛС / паспорт / email в plain. Маскировать (`****`) или вообще не логировать.
- **Почему**: логи попадают в Elasticsearch / Datadog / Loki, имеют другой контур доступа, чем БД. Секрет в логе = секрет, доступный широкому кругу инженеров.

## Правило 5: secrets / debug info не возвращаются в HTTP-ответе

- **Когда**: REST controller возвращает данные клиенту.
- **Правило**: не включать в response — stack trace, версию framework'а, internal id'ы, пути файлов на сервере, exception message с подробностями БД.
- **Почему**: атакующий собирает по таким utечкам fingerprint системы, ищет по нему CVE, эксплуатирует. Generic error (`{"error": "internal"}`) + детали в логе сервера — единственно безопасный путь для prod.
