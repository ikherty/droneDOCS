# О ресурсе

![](docs/assets/hero-bg.jpg)

Репозиторий проекта [propwashservice.com](https://propwashservice.com)

Данные материалы исходят из личного опыта, наблюдений в FPV сообществе. Никакой рекламы, спонсорства, все по личной инициативе для продвижения хобби в массы. Приятного чтения!

Проект базируется на генераторе [VitePress](https://vitepress.dev) и [GitHub Pages](https://pages.github.com/).

Содержимое страниц лежит в папке `docs`. Pull request'ы по улучшению ресурса приветствуются.

## Локальный запуск и отладка

### С помощью pnpm

Нужен Node.js 22.22 или новее (в CI и Docker используется версия из `.node-version`) и [pnpm](https://pnpm.io/installation). Нужную версию pnpm он сам возьмёт из поля `packageManager` в `package.json`.

```shell
pnpm install
pnpm dev
```

Перед коммитом husky сам прогоняет Prettier и ESLint по изменённым файлам. Вручную:

```shell
pnpm format       # Prettier по всему проекту (статьи *.md он не трогает)
pnpm lint         # ESLint, включая блоки кода в статьях
pnpm typecheck    # проверка типов TypeScript и .vue (vue-tsc)
pnpm test         # тесты Orbit Lab (node --test)
pnpm build        # то же, что собирает CI
```

На каждый pull request GitHub Actions проверяет форматирование, линт, типы, тесты и сборку, а после слияния в `master` выкладывает сайт.

### С помощью Docker
1. Запустить докер контейнер
    ```bash
    docker compose -f docker/compose.local.yaml up --build
    ```
    > Данная команда соберёт образ и запустит контейнер
1. [Перейти на http://localhost:5173](http://localhost:5173). Проверить, что всё запустилось
1. Открыть свою любимую IDE и редактировать файлы в папке `docs/`
    > Ваши изменения должны моментально отображаться в браузере
1. По окончании работы остановить контейнер
    - Вернуться в терминал из шага 1 и нажать `CTRL + C`
    - Или открыть новый терминал и прописать команду остановки
        ```bash
        docker compose -f docker/compose.local.yaml stop
        ```
1. Или даже удалить контейнер, образ и сеть (докер создаёт сеть по умолчанию, ему это нужно для работы)
    ```bash
    docker compose -f docker/compose.local.yaml down --rmi all --volumes --remove-orphans
    ```

Примечание: моментально в браузере отображаются только изменения в папке `docs/`. После изменения других файлов (добавили библиотеку, поменяли конфигурацию и т. п.) нужно пересобрать образ и перезапустить контейнер.

### Авторы

- Валентина, Михаил - команда [PropWash Service](https://github.com/ikherty)
- Андрей Щ. - [EIIIE](https://github.com/EIIIE)
- Дмитрий В. - [dimazollo](https://github.com/dimazollo)
- Никита - [Suput](https://github.com/Suput)
