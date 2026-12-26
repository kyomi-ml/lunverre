<p align="center">
  <a href="https://github.com/kyomi-ml/lunverre/releases/download/v3.0.0/Lunverre-3.0.0-Preview.mp4"><img width="100%" src="media/cover.png" alt="Lunverre 3.0. Ваша коллекция. Цены, цели и заметки."></a>
</p>

<p align="center"><b>Windows x64 &nbsp; · &nbsp; 3.0.0 &nbsp; · &nbsp; Русский и английский &nbsp; · &nbsp; MIT</b></p>
<p align="center">
  <a href="https://github.com/kyomi-ml/lunverre/releases/download/v3.0.0/Lunverre-3.0.0-Portable.exe"><img src="media/exe.svg" alt="Скачать Portable EXE" width="246"></a>
  &nbsp;
  <a href="https://github.com/kyomi-ml/lunverre/releases/download/v3.0.0/Lunverre-3.0.0-x64.msi"><img src="media/msi.svg" alt="Скачать установщик MSI" width="246"></a>
</p>
<p align="center"><a href="https://github.com/kyomi-ml/lunverre/releases/download/v3.0.0/Lunverre-3.0.0-Preview.mp4"><b>Смотреть со звуком · 32 с</b></a> &nbsp; / &nbsp; <a href="docs/GUIDE.md">Руководство</a> &nbsp; / &nbsp; <a href="https://github.com/kyomi-ml/lunverre/releases/latest">Все файлы</a> &nbsp; / &nbsp; <a href="README.en.md">English</a></p>

# Lunverre

Вчера вы нашли плёночную камеру за 48 900 ₽. Сегодня увидели похожую, дешевле на пять тысяч. У какой в комплекте объектив? И сколько стоила первая неделю назад?

**Lunverre** хранит ваши находки на компьютере. Заносите цену вручную, добавляйте заметки и сравнивайте до трёх вариантов рядом. Чтобы вернуться к любой записи, нажмите <kbd>Ctrl</kbd> + <kbd>K</kbd> и наберите часть названия. Регистрация не нужна.

[![Фрагмент фильма. Сравнение трёх камер в Lunverre](media/tour.gif)](https://github.com/kyomi-ml/lunverre/releases/download/v3.0.0/Lunverre-3.0.0-Preview.mp4)

<p align="center"><a href="https://github.com/kyomi-ml/lunverre/releases/download/v3.0.0/Lunverre-3.0.0-Preview.mp4">Полное видео с музыкой · 1080p · 60 кадров/с · MP4</a></p>

## Какой файл выбрать

| Для чего | Скачать | Что произойдёт |
| --- | --- | --- |
| Познакомиться с приложением | [Portable EXE](https://github.com/kyomi-ml/lunverre/releases/download/v3.0.0/Lunverre-3.0.0-Portable.exe) | Запуск без установки. Профиль и компоненты сохраняются в AppData. |
| Пользоваться каждый день | [Установщик MSI](https://github.com/kyomi-ml/lunverre/releases/download/v3.0.0/Lunverre-3.0.0-x64.msi) | Установка для текущего пользователя, ярлык в меню «Пуск». |

> [!IMPORTANT]
> **Переход с NFA Hub 2.5.0**. MSI заменяет установленное приложение. В Lunverre доступны локальный каталог и личный архив. Автоматического сбора цен, внешних подключений и операций с площадками нет. Перед обновлением [сохраните исходные данные и проверьте границы переноса](docs/INSTALL.md). Для пробы используйте EXE с отдельной папкой.

Оба файла подписаны локальным сертификатом сборки. На другом ПК Windows может показать неизвестного издателя. Сверьте [SHA-256](https://github.com/kyomi-ml/lunverre/releases/download/v3.0.0/Lunverre-SHA256SUMS.txt) по [инструкции](docs/INSTALL.md). Если WebView2 отсутствует, приложение предложит загрузку компонента Microsoft или работу в браузере.

## От первой записи до решения

1. **Запишите находку.** На странице «Обзор» нажмите «Добавить запись». Укажите название и цену. В заметке сохраните то, чего не видно из цифр.
2. **Задайте цель.** Включите наблюдение. Если при очередной ручной правке цена опустится до цели или ниже, событие появится в «Уведомлениях».
3. **Сравните варианты.** В «Каталоге» выберите две или три записи и откройте сравнение. Для повторяющихся подборок сохраните запрос или настройте пресет.
4. **Оставьте нужное под рукой.** На «Обзоре» нажмите «Настроить». Переставьте виджеты, скройте лишнее и выберите до шести быстрых действий.

![Главная страница с графиком активности, сводкой и недавними событиями](media/overview.png)

| [Наблюдение](media/screens/watchlist.png) | [Аналитика](media/screens/analytics.png) |
| --- | --- |
| ![История цен](media/screens/watchlist.png) | ![Активность по дням и часам](media/screens/analytics.png) |
| Цена, цель и история изменений рядом. | Откройте день, чтобы посмотреть его по часам. |

[Посмотреть все 12 экранов](docs/GUIDE.md) · [Скачать руководство для чтения без сети](https://github.com/kyomi-ml/lunverre/releases/download/v3.0.0/Lunverre-3.0.0-Guide.html) · Снимки и видео используют демонстрационные данные.

## Частые вопросы

**Куда делось окно после нажатия на крестик?** Оно в системном трее. Дважды щёлкните по значку или снова откройте ярлык. Для полного выхода выберите «Завершить Lunverre» в меню значка.

**Что хранится на диске?** Каталог, история, настройки, архив и вложения. Рабочая SQLite и экспорт JSON доступны в открытом виде. Резервные копии зашифрованы и связаны с пользователем Windows. [Как устроено хранение](PRIVACY.md).

**Можно пользоваться без интернета?** Да, с установленным WebView2 или доступным браузером. Для первой загрузки недостающего WebView2 требуется сеть. Изменения цен вносит владелец коллекции.

**Как получить помощь?** Сначала откройте [решения частых проблем](docs/INSTALL.md). Если проблема повторяется, [создайте обращение](https://github.com/kyomi-ml/lunverre/issues/new) с версией Windows и шагами на пустом профиле. Уберите из снимков и сообщений личные данные.

## Материалы проекта

[Возможности и клавиши](docs/GUIDE.md) · [Установка и восстановление](docs/INSTALL.md) · [Что нового](CHANGELOG.md) · [Проверки 3.0.0](docs/QA.md)

[Сборка и архитектура](docs/DEVELOPMENT.md) · [Участие](CONTRIBUTING.md) · [Безопасность](SECURITY.md) · [Лицензия MIT](LICENSE) · [Библиотеки](THIRD_PARTY_NOTICES.md)
