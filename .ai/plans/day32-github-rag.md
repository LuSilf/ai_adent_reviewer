# Plan: Day 32 — GitHub PR auto-review с RAG

> Source PRD: [`PRD-day32.md`](../../PRD-day32.md). Контекст: [`PRD.md`](../../PRD.md), [`SPEC.md`](../../SPEC.md), [`PLAN.md`](../../PLAN.md).
>
> **Принцип нарезки — tracer bullet:** каждая фаза — вертикальный срез сквозь все слои, демо-фабильный сам по себе. Тесты Red-Green по ходу каждой фазы, не отдельной фазой в конце.

## Architectural decisions

Решения, действующие на все фазы:

- **VCS-абстракция:** интерфейс `VcsClient` с методами `parseReviewUrl(url) → { provider, ref }`, `getReviewDiff(ref) → ReviewDiff`, `postNote(ref, body) → { id }`. `ReviewRef` — дискриминированный union: `{ kind: 'gitlab', projectPath, iid }` либо `{ kind: 'github', owner, repo, pullNumber }`. Конкретные реализации (GitLab / GitHub) живут за интерфейсом, ядро их не знает.
- **CLI-контракт:** один позиционный аргумент — review URL. Провайдер детектится по host'у URL'а. Никаких флагов `--provider`. Внутри одного бинаря работают и GitLab MR, и GitHub PR. Опциональный флаг `--dry-run` (или `--no-post`) — пропускает шаг постинга, выводит готовый комментарий в stdout / в файл `./logs/dry-run-<provider>-<id>.md`. По умолчанию выключен.
- **Auto-fallback в dry-run:** если токен валиден на чтение (diff поднимается), но при попытке `postNote` API отвечает 403/404 (нет write-прав на чужой репо), CLI логирует warning и сваливается в dry-run-вывод. Это даёт демо на любом публичном PR без spam'а в чужие репозитории.
- **Маркер бота:** `<!-- pi-reviewer v1 -->` (миграция с прежнего `<!-- mr-review-bot v1 -->`). Один маркер на все провайдеры и все версии в рамках major-цикла.
- **Базовая терминология:** «PR / review / merge request» — generic в коде и доках. Переменные/типы используют neutral-имена (`ReviewRef`, `getReviewDiff`, не `MrRef` / `getMrDiff`).
- **Конфиг через ENV:** существующие — `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`, `GITLAB_URL`, `GITLAB_TOKEN`, `RULES_DIR`, `PROMPTS_DIR`. Новые — `GITHUB_TOKEN`, `GITHUB_BASE_URL` (опционально, для Enterprise), `EMBEDDING_BASE_URL`, `EMBEDDING_API_KEY`, `EMBEDDING_MODEL`, `RAG_ENABLED` (default `true`), `RAG_TOP_K` (default `5`).
- **GitHub API контракт:** `GET /repos/{owner}/{repo}/pulls/{n}` — метаданные PR; `GET /repos/{owner}/{repo}/pulls/{n}/files` — изменённые файлы с patch'ами; `POST /repos/{owner}/{repo}/issues/{n}/comments` — общий комментарий (issue API штатно работает на PR'ах). Авторизация — `Authorization: Bearer <GITHUB_TOKEN>`.
- **GitHub PR URL формат:** `https://<host>/<owner>/<repo>/pull/<number>`. Парсер должен поддерживать как `github.com`, так и Enterprise-хосты.
- **Корпус для RAG:** только `./rules/*.md`. Никакой индексации кода проекта (он попадает через diff в user-message). Confluence и прочие источники — backlog.
- **Chunking:** markdown-aware, режется по `##` / `###`. Нижний порог чанка ~100 токенов (мелкие склеиваются с соседним), верхний ~1500 (большие режутся дальше по абзацам). Метаданные чанка: `source` (имя файла), `headerPath` (путь по заголовкам).
- **Embedding API:** OpenAI-compatible `POST /v1/embeddings`. Тело — `{ model, input: string[] }`, ответ — `{ data: [{ embedding: number[] }] }`. Этот контракт обязателен для любого провайдера, который мы поддерживаем.
- **Vector store:** in-memory массив записей `{ chunk, source, headerPath, embedding: Float32Array }`. Поиск — линейный проход с cosine similarity. Никаких native deps (`hnswlib-node`, `sqlite-vss`). Disk-кэш — backlog.
- **Query формат:** один embedding-запрос на весь PR. Текст: список изменённых файлов + первые ~500 символов diff'а. Per-file / per-hunk — backlog.
- **Augmentation:** top-K чанков подмешивается в system prompt отдельной секцией (заголовок типа `## Правила, релевантные к этому PR (RAG top-K)`). Поведенческий блок промпта не трогается.
- **RAG kill-switch:** при `RAG_ENABLED=false` в system prompt идёт полный текст всех правил (как сейчас), retrieval не вызывается. Дедуп между режимами — XOR: либо top-K, либо полный набор; одновременно нельзя.
- **Идентичность бота:** комментарии бота помечаются маркером, маркер используется и для добавления, и для будущей upsert-логики (которая в backlog). Ничего сверх этого в этой фазе не делаем.
- **Permissions / capability:** GitHub PAT и `GITHUB_TOKEN` в Action имеют права только на чтение PR и пост комментариев. Approve / merge / push / close — недоступны технически.
- **GitHub Action workflow контракт:** триггер `pull_request` с типами `[opened, synchronize, reopened]`; permissions `contents: read`, `pull-requests: write`; runner `ubuntu-latest`; secrets `LLM_BASE_URL/KEY/MODEL`, `EMBEDDING_BASE_URL/KEY/MODEL` пробрасываются как env; `GITHUB_TOKEN` встроенный.
- **Runtime:** TypeScript, Node ≥ 20, dev через `tsx`. Переход на `bun` не делается.
- **Тестирование:** Red-Green в каждой фазе. Тесты внешнего поведения, не реализации. Pure-модули — unit, модули с внешним API — контрактные с моками HTTP.

---

## Phase 1 — GitHub tracer без RAG

**User stories из PRD:** 1, 2, 3, 4, 6, 7, 8, 15, 16, 18, 26, 27, 28, 30.

### What to build

Вертикальный срез от GitHub PR URL до комментария в этом PR. Извлекается интерфейс `VcsClient`, существующая GitLab-реализация мигрирует под него, добавляется GitHub-реализация. CLI получает URL, по host'у определяет провайдера, дальше ядро (загрузка правил, вызов LLM, парсинг findings, рендер markdown, постинг) работает identical для обеих платформ. Правила в этой фазе ещё идут в system prompt **полным набором** — как в текущем GitLab-tracer'е. RAG появится в фазе 2.

Маркер бота на этой же фазе мигрирует на `<!-- pi-reviewer v1 -->`. Терминология в коде и доке (которую правим) — generic. Существующий GitLab-сценарий продолжает работать, регрессии не вносим.

Этой же фазой добавляется `--dry-run` флаг и auto-fallback в dry-run при отсутствии прав на постинг (403/404 от write-endpoint'а). Это нужно, чтобы демо в фазе 4 могло прогоняться против живых open-source PR'ов в чужих репо без спама.

Тесты пишутся по ходу: контрактные на оба VCS-клиента (моки HTTP с фикстурами happy-path), unit на identity (маркер добавляется один раз, корректно детектится в существующем теле).

### Acceptance criteria

- [ ] `npm run dev -- <github-pr-url>` отрабатывает без ошибок на реальном GitHub PR
- [ ] `npm run dev -- <gitlab-mr-url>` продолжает работать как раньше (регрессий нет)
- [ ] В обоих случаях (если есть write-права) в PR/MR появляется один общий комментарий с маркером `<!-- pi-reviewer v1 -->`
- [ ] Флаг `--dry-run` пропускает постинг и выводит готовый комментарий в stdout + в `./logs/dry-run-<provider>-<id>.md`
- [ ] Без флага: при 403/404 от `postNote` CLI логирует warning и сваливается в dry-run-вывод вместо падения
- [ ] Комментарий содержит блок findings с категориями `rule / bug / security / error-handling / logic` (как сейчас)
- [ ] CLI авто-определяет провайдера по URL, без флагов
- [ ] `GITHUB_TOKEN` (PAT) поддерживается локально; `GITHUB_BASE_URL` опционален для Enterprise
- [ ] Контрактные тесты на `GitLabClient` и `GitHubClient` зелёные на моках API (включая 403/404 на postNote)
- [ ] Unit-тесты на `identity` (новый маркер) зелёные
- [ ] `npm run typecheck` зелёный

---

## Phase 2 — RAG end-to-end

**User stories из PRD:** 5, 10, 11, 12, 13, 14, 17, 19, 29, 31, 32.

### What to build

Поверх работающего GitHub/GitLab-tracer'а добавляется retrieval-augmented слой. Появляются модули: chunker (markdown-aware разбиение правил с метаданными), embeddings-клиент (OpenAI-compatible), in-memory vector store (cosine), rag-retrieval оркестратор. `rules-loader` адаптируется — возвращает и полный текст (для kill-switch), и список чанков (для RAG).

CLI на старте: индексирует rules, формирует query из имён изменённых файлов + начала diff'а, делает retrieval, top-K чанков подмешивает в system prompt отдельной секцией. JSONL-телеметрия логирует retrieved chunks с их metadata (source + headerPath + similarity score). Конфиг через `EMBEDDING_*` env-переменные; `RAG_ENABLED=false` возвращает поведение фазы 1 (full-context).

В этой же фазе расширяется `.env.example` под две группы провайдеров (chat + embeddings) с примерами cloud (OpenAI / Voyage / OpenRouter) и local (Ollama).

Тесты: chunker (header parsing, sliding с порогами), vector-store (cosine ranking, top-K, edge cases), rag-retrieval (оркестрация с моками embeddings и vector-store), rules-loader (chunks output на тестовой директории).

### Acceptance criteria

- [ ] `RAG_ENABLED=true` (default) — на старте CLI логирует «индексирование N чанков», в JSONL виден список retrieved chunks для каждого PR
- [ ] `RAG_ENABLED=false` — поведение идентично фазе 1 (правила полным текстом в промпт), retrieval не вызывается
- [ ] Embedding-клиент работает с OpenAI-compatible endpoint'ом (Ollama проверен на `nomic-embed-text`)
- [ ] System prompt в JSONL-логе содержит отдельную секцию с заголовком про релевантные правила и top-K чанков
- [ ] Unit-тесты на `chunker`, `vector-store`, `rag-retrieval`, `rules-loader` зелёные
- [ ] Контрактные тесты на `embeddings` (мок `/v1/embeddings`) зелёные
- [ ] `npm run typecheck` зелёный
- [ ] Демо: на одном и том же PR видна разница между `RAG_ENABLED=true` (топовые правила в промпте) и `RAG_ENABLED=false` (все правила) — сверяется по JSONL

---

## Phase 3 — CI artifact + demo corpus + docs

**User stories из PRD:** 9, 20, 21, 22, 23, 24, 25.

### What to build

Готовый pipeline упаковывается в форму, пригодную к подключению к произвольному репозиторию: GitHub Action workflow, расширенный демо-корпус правил, обновлённый README. Никаких новых код-модулей — упаковка и документация.

Workflow: триггер `pull_request` с типами `[opened, synchronize, reopened]`, минимальные permissions (`contents: read`, `pull-requests: write`), runner `ubuntu-latest`, шаги — checkout, setup-node@v4 (20), `npm ci`, `npm run dev -- <pr-url>`. Secrets — `LLM_*` и `EMBEDDING_*` пробрасываются как env, `GITHUB_TOKEN` встроенный.

Корпус правил расширяется до 8–12 markdown-файлов под разные тематики: kotlin conventions (есть), kotlin JPA entities, naming conventions, error handling, null safety, SQL migrations, security, tests, logging, API design. Источники — open-source style guides + дистиллят best practices. Каждый файл структурирован под чанкинг (множество `##` разделов).

README обновляется: разделы про GitHub-mode, RAG-конфиг (две группы env-переменных), локальный демо-сценарий с Ollama (3-step: `ollama serve`, `ollama pull`, `npm run dev`), туду про self-hosted runner для cloud-CI с локальным Ollama. `.env.example` финализируется с примерами под облачный и локальный сетапы.

### Acceptance criteria

- [ ] `.github/workflows/review.yml` синтаксически валиден (GitHub принимает при push'е)
- [ ] Workflow читает все нужные secrets и пробрасывает их как env переменные в шаг запуска CLI
- [ ] Минимальные permissions: `contents: read`, `pull-requests: write`
- [ ] В `./rules/` 8–12 markdown-файлов разной тематики, каждый структурирован под header-chunking
- [ ] README содержит разделы: «Quickstart GitHub», «Quickstart GitLab», «RAG конфигурация», «Демо с Ollama», «GitHub Action — установка»
- [ ] `.env.example` содержит блоки под облачный и локальный сетапы с комментариями
- [ ] На расширенном корпусе виден эффект retrieval'а: для разных PR'ов в JSONL — разные top-K (сверяется на 2–3 тестовых PR'ах из фазы 4)

---

## Phase 4 — Live smoke / acceptance demo

**User stories из PRD:** все, но валидируются end-to-end.

### What to build

Реальный прогон pipeline'а на живых open-source PR'ах через `--dry-run` (с auto-fallback). Этой фазой задание считается выполненным.

Демо-сценарий — **не учебный репо, а живые PR'ы в публичных open-source проектах** разной природы. Кандидаты подбираются под тематики корпуса правил: один PR с Kotlin-кодом (стек Spring/JPA, триггерит kotlin/jpa/null-safety), один с SQL-миграцией (триггерит sql-migrations/security), один с возможной обработкой секретов / auth-логикой (триггерит security/error-handling). Конкретные репо/PR выбираются на старте фазы, главное — публичные и доступные на чтение через GitHub API.

Локально поднимается Ollama (`ollama serve` + `ollama pull llama3.1:8b` + `ollama pull nomic-embed-text`), `.env` настраивается под локальный режим. CLI запускается с `--dry-run` (либо без флага — auto-fallback сработает на 404 от write-endpoint'а в чужом репо).

Результаты документируются: ссылки на исходные PR'ы (внешние, не управляемые нами), сами комментарии бота сохраняются в `./logs/dry-run-github-<repo>-<n>.md`, JSONL-транскрипты прогонов остаются в `./logs/`. Сверяется acceptance criteria из PRD: маркер на месте, категории findings корректные, retrieval-секция в system prompt видна в JSONL, retrieved chunks отличаются между PR'ами разной природы.

Опционально (если есть желание реального постинга): один из прогонов делается на собственном репо / fork'е (где есть write-права), чтобы продемонстрировать end-to-end включая GitHub API post.

В случае обнаружения багов на live-прогонах — фиксы возвращаются в фазы 1–3 как hot-fix-коммиты, демо повторяется. README дополняется ссылками на исходные open-source PR'ы и относительными ссылками на сохранённые dry-run-комментарии как пример «вот так это выглядит у нас».

### Acceptance criteria

- [ ] 2–3 живых open-source PR'а, на каждом прогнан CLI с `--dry-run` (либо auto-fallback)
- [ ] Каждый dry-run-комментарий сохранён в `./logs/dry-run-github-<repo>-<n>.md`, осмыслен и релевантен природе PR'а
- [ ] JSONL-логи прогонов сохранены, в каждом виден retrieval-блок с разными top-K для разных PR'ов
- [ ] Опционально: 1 прогон на собственном репо / fork'е с реальным постом коммента (демонстрирует end-to-end путь, включая `postNote`)
- [ ] Стоимость / токены / длительность залогированы (для Ollama стоимость = $0, токены и время — реальные)
- [ ] README содержит ссылки на исходные open-source PR'ы и на сохранённые dry-run-комментарии как примеры работы
- [ ] Все acceptance criteria из PRD-day32 (раздел Further Notes) отмечены как выполненные
- [ ] Команда `npm test` зелёная (все тесты из фаз 1–2)
- [ ] Команда `npm run typecheck` зелёная
