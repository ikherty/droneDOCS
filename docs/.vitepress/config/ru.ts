import { defineAdditionalConfig, type DefaultTheme } from "vitepress";

export const ru = defineAdditionalConfig({
  lang: "ru-RU",
  description: "Справочник по FPV хобби",
  title: "Справочник по FPV хобби",

  themeConfig: {
    returnToTopLabel: "Наверх",
    sidebarMenuLabel: "Меню",
    darkModeSwitchLabel: "Оформление",
    lightModeSwitchTitle: "Переключить на светлую тему",
    darkModeSwitchTitle: "Переключить на тёмную тему",
    langMenuLabel: "Изменить язык",
    outline: { label: "Содержание:" },
    lastUpdated: {
      text: "Обновлено",
      formatOptions: {
        dateStyle: "short",
        timeStyle: "short",
      },
    },
    docFooter: {
      prev: "Назад",
      next: "Далее",
    },
    editLink: {
      pattern: "https://github.com/ikherty/droneDocs/edit/master/docs/:path",
      text: "Редактировать эту страницу на GitHub",
    },
    sidebar: sidebar(),
  },
});

function sidebar(): DefaultTheme.SidebarItem[] {
  return [
    {
      text: "Введение",
      collapsed: false,
      items: [
        { text: "Вход в хобби", link: "/ru/intro/beginning" },
        { text: "Самый дешевый старт", link: "/ru/intro/cheapest_start" },
        { text: "Какие дроны НЕ покупать", link: "/ru/intro/not_to_buy" },
        { text: "5 мифов про FPV", link: "/ru/intro/myths" },
        { text: "Глоссарий", link: "/ru/intro/glossarium" },
        { text: "Стили полета", link: "/ru/intro/flightstyles" },
        { text: "Симулятор", link: "/ru/intro/sim" },
        { text: "Аппаратура", link: "/ru/intro/tx" },
        { text: "Видеосвязь", link: "/ru/intro/vrx" },
        { text: "Источники питания", link: "/ru/intro/power" },
      ],
    },
    {
      text: "Покупки",
      collapsed: true,
      items: [
        { text: "Must have вещи для хоббистов", link: "/ru/shop/nessesary" },
        { text: "Для самолетчиков", link: "/ru/shop/airplanes" },
        { text: "Стартовые наборы", link: "/ru/shop/set" },
        { text: "Компоненты для самосборов", link: "/ru/shop/DIY" },
      ],
    },
    {
      text: "Сообщество",
      collapsed: true,
      items: [
        { text: "Чаты", link: "/ru/community/chats" },
        { text: "Полезные материалы", link: "/ru/community/usefull" },
        { text: "Программное обеспечение", link: "/ru/community/software" },
        { text: "Пайка", link: "/ru/community/soldering" },
        { text: "Влагозащита", link: "/ru/community/coating" },
        { text: "Правила полетов", link: "https://fpvcodex.ru/" }, // Внешняя ссылка
        { text: "Перевозка дронов и оборудования", link: "/ru/community/bags" },
      ],
    },
    {
      text: "Настройки",
      collapsed: true,
      items: [
        { text: "Вопросы новичков", link: "/ru/settings/FAQ" },
        { text: "Рейты", link: "/ru/settings/rates" },
        { text: "Скрипты для аппаратуры", link: "/ru/settings/scripts" },
        { text: "Пользователям FrSky", link: "/ru/settings/frsky" },
        { text: "Skyzone SteadyView", link: "/ru/settings/skyzone" },
      ],
    },
  ];
}
