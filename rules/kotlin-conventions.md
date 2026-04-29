---
type: playbook
status: draft
created: 2026-04-15
updated: 2026-04-17
tags: [kotlin, conventions, backend, defensive-coding]
---

# Конвенции Kotlin

Сборник мелких правил, которых мы придерживаемся. Каждое правило — реакция на конкретный баг или класс багов.

## Принципы

- **Компилятор — первая линия обороны.** Если компилятор может поймать ошибку — он должен её ловить. Любая конструкция, которая позволяет молча пропустить инициализацию — потенциальный баг.
- **Explicit > implicit.** Явная передача каждого параметра лучше, чем неявные дефолты — даже если это длиннее.

## Рецепты

### Рецепт 1: Нет default values в конструкторах, которые вызываешь напрямую

- **Когда**: класс (data class или обычный), конструктор которого вызывается из кода — маппинг, создание в сервисе, тестах.
- **Правило**: все параметры конструктора — без default values.
- **Почему**: забываешь передать параметр → компилятор молчит → default value тихо подставляется → невалидный объект, который проходит компиляцию, но ломает инвариант в рантайме.
- **Аналогия**: та же проблема, что у Lombok `@Builder` — все поля опциональные, обязательность теряется, можно собрать неконсистентный объект ([[sources/conversations/2026-04-15-kotlin-conventions|src]], идея из Lusilf Vault / blog «Нам лень писать и мы заставим вас страдать»).
- **Подводные камни**:
  - Добавляешь новое поле в класс → если есть default — все call site'ы продолжают компилироваться, но новое поле не инициализировано осмысленно.
  - Та же ловушка, что у Lombok `@AllArgsConstructor` + перестановка полей — только в Kotlin вместо перестановки подставляется default.
- **Исключения** (default values допустимы — **не ставить замечание**):
  - Класс помечен Spring Boot properties-аннотациями: `@ConfigurationProperties`, `@ConstructorBinding`. `@DefaultValue("...")` на параметре — идиоматичный способ задать дефолт, это **не** нарушение.
  - Класс предназначен для Jackson-десериализации: помечен `@JsonCreator`, используется как `@RequestBody`, в Feign-клиенте, Kafka consumer, или содержит `@JsonProperty` / `@JsonSetter`.
  - Framework инстанцирует объект через no-arg конструктор / reflection: JPA `@Entity` с `kotlin-jpa` plugin, Spring bean (`@Component`, `@Service`, `@Repository`).
  - default универсален и контекстно-независим: `createdAt: Instant = Instant.now()`, `id: Long = 0` в JPA entity.
- **Код**:

```kotlin
// Плохо — забыл передать comment, компилятор промолчал
data class FeedbackEntity(
    val dialogSummarization: DialogSummarization,
    val userName: String,
    val rating: Int,
    val comment: String? = null  // default → тихая потеря данных
)

// Хорошо — компилятор заставит передать каждое поле
data class FeedbackEntity(
    val dialogSummarization: DialogSummarization,
    val userName: String,
    val rating: Int,
    val comment: String?
)
```

### Рецепт 2: Named arguments при вызовах

- **Когда**: вызов функции или конструктора.
- **Правило**: использовать named arguments. Без имён допустимо, только если 1–2 параметра и смысл очевиден из контекста. **Обязательно**, если аргументы перенесены на новую строку.
- **Почему**: позиционные аргументы — хрупкие: перестановка параметров в сигнатуре компилируется, но меняет семантику. Named arguments делают call site самодокументируемым и устойчивым к рефакторингу.
- **Подводные камни**:
  - Multiline без имён — визуально невозможно понять, что есть что. Если перенёс на строки — именуй.
  - Для 1–2 параметров без имён: убедись, что тип не совпадает (два `String` подряд без имён — ловушка).
- **Код**:

```kotlin
// Плохо — 4 параметра, позиционные, один перепутал и не заметил
createFeedback(dialogId, "user", 5, "great")

// Плохо — перенесли на строки, но без имён
createFeedback(
    dialogId,
    "user",
    5,
    "great"
)

// Хорошо — named arguments
createFeedback(
    dialogSummarizationId = dialogId,
    userName = "user",
    rating = 5,
    comment = "great",
)

// Ок — 1-2 параметра, смысл очевиден
listOf(item)
repository.findById(id)
```

## Смежные playbook'и

- [[playbooks/kotlin-jpa-entity-mapping|JPA Entity Mapping]] — `val id: Long = 0` в теле entity не нарушает рецепт 1 (это не параметр конструктора). Пример того, как entity-конструкторы следуют правилу: бизнес-поля без default, `id` — в body.
- [[concepts/builder-pattern|Builder pattern]] — в Kotlin Builder не нужен: named arguments + отсутствие default values решают ту же задачу.

## Открытые вопросы

_Пока нет._

## Источники

- [[sources/conversations/2026-04-15-kotlin-conventions|конвенция: default values в конструкторах]] — правило + аналогия с Lombok Builder
- [[sources/web/effective-java-builder-pattern|Effective Java — Builder Pattern]] — оригинальное описание паттерна (Item 2)
