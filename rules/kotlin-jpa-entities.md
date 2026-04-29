# Конвенции: Kotlin + JPA entities

Правила, специфичные для классов, помеченных `@Entity` / `@MappedSuperclass` / `@Embeddable`. Источник большинства багов — конфликт между идиомами Kotlin (`data class`, immutability) и требованиями Hibernate (proxy, lazy init, equality по identity).

## Правило 1: data class запрещён для `@Entity`

- **Когда**: класс помечен `@Entity` / `@MappedSuperclass`.
- **Правило**: НЕ использовать `data class`. Только обычный `class`.
- **Почему**: `data class` генерирует `equals`/`hashCode` по всем `val`-параметрам конструктора. Для JPA-entity это ломает identity:
  - До persist: `id == null` → equals'ы разных entity могут совпадать, конфликт в Set/Map.
  - При lazy load: Hibernate proxy не знает реальных полей, equality на полях даёт ложные результаты.
  - При reattach detached: тот же entity-объект меняет hashCode → пропадает из HashSet.
- **Что вместо**: обычный `class`, явный `equals`/`hashCode` на основе бизнес-ключа (или identity-equality, если нет бизнес-ключа).

## Правило 2: equals/hashCode на основе ID запрещён, если ID nullable до persist

- **Когда**: entity с `@Id var id: Long? = null` (генерируемый ID).
- **Правило**: `equals` и `hashCode` НЕ должны опираться на `id`, пока он nullable до save.
- **Почему**: до persist'а `id == null`, после — присваивается. Если `hashCode` зависит от `id`, объект меняет hash после save → ломаются HashSet/Map, в которые он успели положить.
- **Что вместо**: identity-equality (`this === other`) либо бизнес-ключ (например, natural key — email, slug, …), который не меняется в lifecycle.

## Правило 3: `lateinit` запрещён в JPA-entity

- **Когда**: поле в классе с `@Entity`.
- **Правило**: НЕ использовать `lateinit var` для JPA-полей.
- **Почему**: Hibernate инициализирует entity через no-arg constructor + рефлексию полей. `lateinit` помечает поле как «гарантированно non-null», но Hibernate может не успеть его инициализировать (при lazy load, при detached entity), и доступ упадёт `UninitializedPropertyAccessException` вместо ожидаемого NPE.
- **Что вместо**: `var ...: T? = null` с явным nullable, либо ленивая инициализация через property delegate.

## Правило 4: коллекции в entity — `var` не нужен

- **Когда**: `@OneToMany` / `@ManyToMany` поле.
- **Правило**: использовать `val` + `mutableListOf()` / `mutableSetOf()`, не `var ...: MutableList<T> = mutableListOf()`.
- **Почему**: replace ссылки на коллекцию (через `var`) нарушает orphanRemoval/cascade — Hibernate теряет dirty-checking, потому что отслеживает оригинальный экземпляр коллекции, а не новый.
- **Что вместо**: `val children: MutableList<Child> = mutableListOf()`, изменения через `add` / `remove`.
