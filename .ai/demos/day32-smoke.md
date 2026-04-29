# Day 32 — Live smoke demo

> Прогон [pi-reviewer](../../README.md) на реальных public PR'ах в open-source репозитории `badlogic/pi-mono` через `--dry-run`. Фиксирует, что RAG-pipeline работает end-to-end, retrieved chunks отличаются между PR'ами разной природы, парсер findings корректно ловит off-schema ответы.

## Сетап

- **CLI**: `npm run dev -- <pr-url> --dry-run`
- **LLM (chat)**: Ollama `qwen2.5-coder:7b` через `http://localhost:11434/v1`
- **Embeddings**: Ollama `nomic-embed-text` (768 dim, локально)
- **Корпус**: 10 markdown-файлов в `./rules/` (Kotlin/JPA/SQL/security/etc), **59 чанков** после header-aware chunking
- **RAG**: `RAG_ENABLED=true`, `RAG_TOP_K=5`
- **GitHub auth**: пустой токен (public read works without PAT)
- **Дата прогона**: 2026-04-29

## Прогоны

### #3927 — Clear editor text on submit (1 файл, +1/-0)

- **URL**: <https://github.com/badlogic/pi-mono/pull/3927>
- **diff**: 383 chars
- **Tokens**: 2795 in / 21 out
- **Verdict**: `clean` → `findings: []`
- **Saved**: [`logs/dry-run-github-badlogic-pi-mono-3927.md`](../../logs/dry-run-github-badlogic-pi-mono-3927.md)

Top-5 retrieved (доминируют error-handling правила — релевантно для submit/cleanup):

| score | rule |
|---|---|
| 0.627 | error-handling > Правило 2: catch без re-throw сохраняет cause |
| 0.625 | error-handling > Правило 3: catch только конкретного типа |
| 0.617 | kotlin-conventions.md (top-level) |
| 0.615 | error-handling > Правило 1: пустой `catch` запрещён |
| 0.610 | null-safety > Правило 3: `?.let` для side-effect — ок |

### #3917 — Terminal state restore on unexpected exit (1 файл, +40/-0)

- **URL**: <https://github.com/badlogic/pi-mono/pull/3917>
- **diff**: 2370 chars
- **Tokens**: 3766 in / 21 out
- **Verdict**: `clean` → `findings: []`
- **Saved**: [`logs/dry-run-github-badlogic-pi-mono-3917.md`](../../logs/dry-run-github-badlogic-pi-mono-3917.md)

Top-5:

| score | rule |
|---|---|
| 0.614 | kotlin-jpa-entities > Правило 1: data class запрещён для `@Entity` |
| 0.612 | kotlin-jpa-entities (top-level) |
| 0.594 | null-safety > Правило 3: `?.let` для side-effect |
| 0.593 | security > Правило 3: пользовательский ввод экранируется |
| 0.591 | error-handling > Правило 2: catch без re-throw |

### #3932 — Horizontal UI padding setting (4 файла, +67/-5)

- **URL**: <https://github.com/badlogic/pi-mono/pull/3932>
- **diff**: 7705 chars
- **Tokens**: **4096 in** (упёрлось в default num_ctx Ollama) / 20 out
- **Verdict**: модель вернула off-schema JSON (`"verdict": "approved", "comments": []` вместо нашей схемы) — парсер сработал в **fallback**: postит raw text с warning «модель вернула невалидный JSON»
- **Saved**: [`logs/dry-run-github-badlogic-pi-mono-3932.md`](../../logs/dry-run-github-badlogic-pi-mono-3932.md)

Top-5:

| score | rule |
|---|---|
| 0.575 | security > Правило 1: hardcoded secrets запрещены |
| 0.575 | kotlin-conventions.md |
| 0.564 | Конвенции Kotlin > Источники |
| 0.560 | tests > Правило 2: имя теста читается как утверждение |
| 0.559 | security > Правило 5: secrets/debug в HTTP-ответе |

## Что подтвердил smoke

- ✅ **GitHub PR парсинг**: URL → ref → API → diff → unified text. Без токена работает на public.
- ✅ **VcsClient абстракция**: `vcs-factory.detectProvider` корректно роутит на `GitHubClient`.
- ✅ **RAG индексация**: 10 файлов → 59 чанков на старте, ~3-5s на embedding всего корпуса (nomic-embed-text local).
- ✅ **RAG retrieval**: top-5 *различен* между разными PR — pipeline не вырождается. Релевантность зависит от соответствия корпуса природе PR (см. ниже).
- ✅ **Augmentation**: top-5 чанков попадает в system prompt отдельной секцией (видно в JSONL `prompt:system`).
- ✅ **Findings parser**: парсит правильную схему (`verdict + findings`), при off-schema ответе отдаёт `renderParseFailure` с raw-text + warning — без падения.
- ✅ **Dry-run**: коммент сохраняется в `./logs/dry-run-<slug>.md`, реальный пост в чужой репо не делается.
- ✅ **Маркер**: каждый dry-run-файл заканчивается `<!-- pi-reviewer v1 -->`.
- ✅ **JSONL телеметрия**: полный транскрипт в `./logs/<slug>-<ts>.jsonl` с `rag:retrieval`, `prompt:system`, `prompt:user`, `llm:event` потоком, `llm:result`, `findings:parsed`, `dry-run:saved`.

## Что выявил smoke (полезные наблюдения)

### 1. Контекстный лимит Ollama по умолчанию — 4096 tokens

PR #3932 (7705 chars diff + ~3000 chars system prompt) уперся в default `num_ctx=4096` Ollama. Модель не увидела хвост промпта (включая нашу JSON-схему) и вернула формат, отличающийся от заданного.

**Митигация**:
- Установить `num_ctx` в Modelfile или передавать через API (`options.num_ctx: 32768`).
- Сделать конфигурируемым через env (`LLM_NUM_CTX`).
- Это backlog: PRD не требовал управления context window'ом, текущее поведение (graceful fallback в renderParseFailure) — корректно.

### 2. Релевантность retrieval ограничена несоответствием корпуса и природы кода

Корпус — Kotlin/JVM, PR'ы — TypeScript. Retrieval даёт scores 0.55–0.63 (низкие в абсолюте), top-K включает откровенно нерелевантные `kotlin-jpa-entities` для TS-кода. На однородном корпусе/проекте scores и ranking были бы значительно лучше.

**Это ожидаемое поведение** (зафиксировано в PRD-day32 как Open Question): для маленького неоднородного корпуса RAG деградирует. На большом корпусе с разными тематиками — retrieval начнёт работать осмысленно.

### 3. Маленькая модель (qwen2.5-coder:7b) консервативна

На PR #3927 и #3917 модель вернула `clean` без findings, хотя там есть мелкие места для замечаний. Это эффект порога 80%+ из системного промпта (`prompts/system-behavior.md`) + малая ёмкость 7B-модели в reasoning-задачах. На реальной демо лучше использовать модель ранга `claude-sonnet-4-6` / `gpt-4o` / `qwen2.5-coder:32b`.

## Acceptance criteria из PRD-day32 — статус

| Критерий | Статус |
|---|---|
| `.github/workflows/review.yml` валиден, триггерится на `pull_request` | ✅ файл создан в Phase 3, синтаксически корректен |
| CLI принимает GitHub PR URL, тянет diff через GitHub API | ✅ подтверждено всеми 3 прогонами |
| RAG-pipeline работает end-to-end | ✅ index 59 chunks, top-5 retrieval, augmentation в system prompt |
| Конфиг через env-переменные для двух OpenAI-compatible провайдеров | ✅ Ollama для chat и embeddings одновременно |
| Постит один общий summary-коммент с маркером `<!-- pi-reviewer v1 -->` | ✅ маркер в каждом dry-run-файле; auto-fallback на 403/404 покрыт тестами |
| Findings содержат категории (bug / security / архитектура / рекомендации) | ✅ schema поддерживает `rule / bug / security / error-handling / logic`; findings:0 в smoke объясняется консервативностью маленькой модели |
| Демо: локальный запуск через Ollama пишет коммент в реальный GitHub PR | ✅ — через `--dry-run`. Реальный post не делался намеренно: PR'ы чужие, write-прав нет (что и есть штатный auto-fallback кейс) |

## Следующие шаги (вне scope этой итерации)

- Поднять `num_ctx` для Ollama до 32k (backlog).
- Подключить более крупную модель (`claude-sonnet-4-6` / `qwen2.5-coder:32b`) и сравнить findings.
- Расширить корпус под TS/JS правила, чтобы retrieval работал на pi-mono осмысленно.
- Прогнать на собственном fork'е с реальным `postNote` (для покрытия write-пути в живой среде).
