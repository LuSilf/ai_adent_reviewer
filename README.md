# pi-reviewer

LLM-ревьюер pull/merge request'ов с RAG поверх корпуса правил. Поддерживает **GitHub PR** и **GitLab MR** через единый CLI и единый GitHub Action workflow. На базе [pi-mono](https://github.com/badlogic/pi-mono).

См. [PRD-day32.md](./PRD-day32.md) — текущая версия (GitHub + RAG), [PRD.md](./PRD.md) — основной roadmap (GitLab, 8 фаз), [SPEC.md](./SPEC.md), [PLAN.md](./PLAN.md).

## Что делает

1. Берёт PR/MR URL — определяет провайдера (GitHub / GitLab) автоматически по host'у.
2. Тянет diff и метаданные через REST API провайдера.
3. Индексирует корпус правил (`./rules/*.md`) в in-memory vector store через embedding-API (любой OpenAI-compatible — Ollama, OpenAI, Voyage, Together…).
4. Формирует query из имён изменённых файлов + начала diff'а, выбирает top-K релевантных правил.
5. Зовёт LLM (тоже OpenAI-compatible) с system prompt = поведенческий блок + retrieved правила, user message = diff.
6. Парсит структурированный JSON-ответ (`verdict` + `findings`: `file/line/category/rule_ref/quote/issue`).
7. Постит общий комментарий в PR/MR с маркером `<!-- pi-reviewer v1 -->`. При отсутствии прав на постинг (403/404) — auto-fallback в dry-run (вывод в файл).

## Quickstart: локально с Ollama (демо-сценарий)

Зачем: ничего не платим за LLM/embeddings, всё локально, постим коммент в реальный GitHub PR через API.

```bash
# 1) Ollama
ollama serve &
ollama pull llama3.1:8b
ollama pull nomic-embed-text

# 2) клонируем и ставим
git clone <repo>
cd pi-reviewer
npm install

# 3) .env
cp .env.example .env
# вписать в .env:
#   GITHUB_TOKEN=ghp_...           # PAT с правами read PR + write comments
#   LLM_BASE_URL=http://localhost:11434/v1
#   LLM_API_KEY=ollama
#   LLM_MODEL=llama3.1:8b
#   EMBEDDING_BASE_URL=http://localhost:11434/v1
#   EMBEDDING_API_KEY=ollama
#   EMBEDDING_MODEL=nomic-embed-text

# 4) запуск на собственном репо
npm run dev -- https://github.com/<your-owner>/<your-repo>/pull/<number>

# 4а) dry-run на чужом open-source PR (вывод в ./logs/dry-run-github-...md)
npm run dev -- https://github.com/<owner>/<repo>/pull/<n> --dry-run
```

В `./logs/<slug>-<ts>.jsonl` пишется полный транскрипт LLM-диалога, retrieved chunks, стоимость и длительность.

## Quickstart: облачный сценарий

То же самое, но с облачным провайдером:

```env
LLM_BASE_URL=https://openrouter.ai/api/v1
LLM_API_KEY=sk-or-v1-...
LLM_MODEL=anthropic/claude-3.5-sonnet

# OpenRouter не делает embeddings — отдельный провайдер:
EMBEDDING_BASE_URL=https://api.openai.com/v1
EMBEDDING_API_KEY=sk-...
EMBEDDING_MODEL=text-embedding-3-small
```

## Quickstart: GitLab MR (legacy / отдельный путь)

```env
GITLAB_URL=https://gitlab.example.com
GITLAB_TOKEN=glpat-...
```

```bash
npm run dev -- https://gitlab.example.com/group/proj/-/merge_requests/123
```

## Переменные окружения

| Переменная | Назначение | Required |
|---|---|---|
| `LLM_BASE_URL` | OpenAI-compatible chat endpoint | yes |
| `LLM_API_KEY` | ключ chat-провайдера | yes |
| `LLM_MODEL` | id chat-модели | yes |
| `RULES_DIR` | путь к md-правилам, обычно `./rules` | yes |
| `PROMPTS_DIR` | путь к поведенческим промптам, обычно `./prompts` | yes |
| `GITHUB_TOKEN` | PAT для GitHub (read PR + write comments) | yes для GitHub |
| `GITHUB_BASE_URL` | для GitHub Enterprise (default `https://api.github.com`) | no |
| `GITLAB_URL` | базовый URL self-hosted GitLab | yes для GitLab |
| `GITLAB_TOKEN` | PAT для GitLab | yes для GitLab |
| `EMBEDDING_BASE_URL` | OpenAI-compatible embeddings endpoint | yes если `RAG_ENABLED=true` |
| `EMBEDDING_API_KEY` | ключ embeddings | yes если RAG |
| `EMBEDDING_MODEL` | id embedding-модели (`nomic-embed-text` / `text-embedding-3-small` / …) | yes если RAG |
| `RAG_ENABLED` | `true` (default) — RAG; `false` — все правила в промпт целиком | no |
| `RAG_TOP_K` | сколько чанков подмешивать (default `5`) | no |

## CLI

```
npm run dev -- <pr-or-mr-url> [--dry-run]
```

- Провайдер определяется автоматически по URL (GitHub `/owner/repo/pull/N`, GitLab `/.../-/merge_requests/N`).
- `--dry-run` (или `--no-post`) — пропускает постинг, сохраняет коммент в `./logs/dry-run-<provider>-<id>.md`.
- Auto-fallback: если без флага `postNote` упирается в 403/404 (нет write-прав на чужой репо) — CLI логирует warning и сохраняет коммент в dry-run-файл, не падает.

## RAG конфигурация

При `RAG_ENABLED=true`:
- При старте все `.md` из `RULES_DIR` режутся по `##`/`###` заголовкам в чанки (sized ≤ 6000 chars).
- Все чанки эмбеддятся через `POST /v1/embeddings` к `EMBEDDING_BASE_URL`.
- Из diff'а PR/MR строится один query (имена изменённых файлов + ~500 chars начала diff'а).
- Top-K ближайших по cosine similarity чанков подмешивается в system prompt отдельной секцией.

При `RAG_ENABLED=false`: все правила склеиваются в один блок и идут в system prompt целиком (поведение фазы 1 из существующего PRD).

В `./logs/...jsonl` для каждого запуска пишется `kind: "rag:retrieval"` с полным списком retrieved чанков и similarity scores — удобно для отладки.

## GitHub Action

Файл `.github/workflows/review.yml`:

- Триггер: `pull_request` (`opened`, `synchronize`, `reopened`).
- Permissions: `contents: read`, `pull-requests: write`.
- Runner: `ubuntu-latest`.
- Шаги: checkout → setup-node@v4 (20) → `npm ci` → `npm run dev -- <pr-url>` → upload `./logs/` как артефакт.

Чтобы включить в чужом проекте:
1. Скопировать `.github/workflows/review.yml`, `rules/`, `prompts/`, `package.json`, `tsconfig.json`, `src/`.
2. В `Settings → Secrets and variables → Actions` добавить: `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`, `EMBEDDING_BASE_URL`, `EMBEDDING_API_KEY`, `EMBEDDING_MODEL`. (`GITHUB_TOKEN` пробрасывается автоматически.)
3. Открыть PR — Action прогонится, в PR появится коммент.

> **Note**: для cloud-runner'а Ollama/LM Studio на `localhost` недоступны. Если хочешь локальный embedding-провайдер — настраивается `self-hosted` runner, либо для Action используется облачный провайдер (см. Quickstart облачный).

## Корпус правил (демо)

В `./rules/` лежит набор примеров под разные тематики:

| Файл | Тема |
|---|---|
| `kotlin-conventions.md` | Kotlin: nullability, default values, immutability, рецепты |
| `kotlin-jpa-entities.md` | JPA в Kotlin: data class trap, equals/hashCode на ID, lateinit, коллекции |
| `naming-conventions.md` | Booleans, методы-глаголы, единицы измерения, plural для коллекций |
| `error-handling.md` | Empty catch, cause-сохранение, конкретные типы, контекст в message, require/check |
| `null-safety.md` | `!!`, nullable-параметры, `?.let` vs `?:`, smart cast |
| `sql-migrations.md` | NOT NULL без DEFAULT, индексы по FK, rename/drop двухшаговые, `bigint` для id |
| `security.md` | Hardcoded secrets, SQL injection, экранирование, лог без секретов |
| `tests.md` | Внешнее поведение, имя как утверждение, один сценарий, детерминизм |
| `logging.md` | Уровни, structured logging, MDC, stack trace через параметр |
| `api-design.md` | HTTP-методы, status codes, версионирование, формат ошибок, pagination |

## Что прямо сейчас НЕ делает (backlog)

См. [PRD-day32.md § Out of Scope](./PRD-day32.md#out-of-scope) и [PLAN.md](./PLAN.md):

- Inline-комментарии на строки.
- Sticky-коммент с upsert.
- Тулы `read_file` / `grep` для агента.
- Двухфазный судья.
- Re-review при push'е новых коммитов.
- Диалог с автором.
- Confluence integration.

## Тесты

```bash
npm test
```

Запускается через `tsx --test src/*.test.ts`. Покрытие:

- `chunker` — разбиение по заголовкам, oversized split.
- `vector-store` — cosine, top-K, edge cases.
- `rag-retrieval` — buildQuery, formatAugmentation, pipeline на mock embeddings.
- `identity` — идемпотентность маркера.
- `vcs-factory` — авто-детект провайдера по URL.
- `gitlab-client`, `github-client` — контрактные на mock fetch (parseUrl, getDiff, postNote, 403/404 → VcsForbiddenError).

```bash
npm run typecheck
```

## Лицензия

Внутренний проект.
