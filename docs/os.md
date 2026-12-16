# Адаптер ОС

`packages/core/modules/os/index.ts` — единственный публичный вход для системных операций CLI, сервера и native. Браузер и доменные модули `core` не могут его импортировать.

```ts
import { os } from "../../../core/modules/os/index.ts";

os.platform; // process.platform, определяется при загрузке
os.supported; // true для Linux, Windows и macOS
os.capabilities.nativeDesktop; // резидент (трей, хоткей): Linux, Windows, macOS (при наличии GTK4)
os.capabilities.gtkPalette; // GTK-палитра: Linux, Windows, macOS (при наличии GTK4)
os.capabilities.giLoader; // предзагрузка GIO в helper: только Linux
os.capabilities.processInspection;
const processes = os.processes.list();
const cwd = await os.processes.workingDirectory(pid, projectPath);
await os.tools.moveNoReplace(source, destination);
```

## Структура

```text
packages/core/modules/os/
  index.ts                  публичный API и типы
  os.ts                     выбор адаптера, capabilities и единый фасад
  contract.ts               процесс и интерфейс контроллера палитры
  modules/linux/            /proc, X11, GIO, D-Bus, Secret Service, трей
  modules/darwin/           macOS: ps/lsof, Keychain (security), open, osascript, GTK-палитра, Swift-помощник
  ../os-posix/              общий POSIX-код Linux и macOS: агенты, Git askpass, Docker/bash, токены CLI
  modules/windows/          Win32-процессы, Credential Manager, меню Пуск, окно Chromium, GTK-палитра, трей, хоткей
```

Подмодули `linux` и `windows` приватны для фасада. Новая ОС регистрируется в `createOs`; потребители сохраняют вызовы `os.*`. Фабрика экспортирована для проверки выбора платформы. Singleton `os` выбирает систему один раз, а пользовательские настройки окружения (XDG, LOCALAPPDATA, SHELL) читаются при обращении.

## Ответственность API

| API                                                  | Что адаптирует                                                                                                                                                          |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dataHome`, `desktopPaths`, `homeDirectory`, `shell` | Пользовательские каталоги и командную оболочку                                                                                                                          |
| `processes`                                          | Список процессов, потомков, identity для защиты от повторного использования PID, cwd, сигнал и ожидание завершения                                                      |
| `tools`                                              | Запуск процессов (`execFile`, `exec`, `execFileSync`, `spawnProcess`), перенос без перезаписи, изолированный Python helper и поиск ripgrep                              |
| `windows`                                            | Открытие браузера/app-окна, поиск, активацию, скрытие и закрытие палитры                                                                                                |
| `catalog`                                            | Ленивую загрузку GIO-каталога и иконок внутри native-процесса с GI loader                                                                                               |
| `secrets`                                            | Системное хранилище секретов: `available`, `get`, `set`, `delete` (ключ — `service` и `account`); `available` не бросает ошибок, разблокировка может показать диалог ОС |
| `shortcutStatus`, `shortcutAvailable`, `desktopPid`  | Desktop-интеграцию без загрузки GTK                                                                                                                                     |
| `runDesktop`                                         | Resident; приложение передаёт каталог настроек и фабрику контроллера палитры                                                                                            |
| `installDesktop`                                     | Установку из текущего checkout, с учётом XDG и пробелов в пути                                                                                                          |

`moveNoReplace` не перезаписывает существующую запись. GNU mv при совпадении может успешно завершиться, оставив источник на месте: вызывающий код проверяет результат переноса и сообщает о конфликте. Проверки допустимости путей и ошибки HTTP остаются в workspace, а не в OS-адаптере.

## Запуск дочерних процессов

CLI и сервер запускают дочерние процессы только через `os.tools`:

```ts
const { stdout } = await os.tools.execFile("git", ["status", "--short"], { cwd });
await os.tools.exec("npm run build", { cwd });
os.tools.execFileSync(process.execPath, [script], { cwd });
const child = os.tools.spawnProcess({ command, args, stdio: "ignore", detached: true });
```

- **Windows:** фоновые процессы получают `windowsHide: true` автоматически, поэтому из безконсольного сервера (daemon, меню Пуск) не появляется окно консоли. Видимое окно включается только явным `visible: true` для foreground-процесса (например, `--server`). Команды ищутся по `PATH`/`PATHEXT`; `.cmd`/`.bat` автоматически запускаются через `cmd.exe` с экранированием каждого аргумента, а `shell` и `exec` используют системную оболочку.
- **Linux и macOS:** те же вызовы работают без платформенных веток; `visible` игнорируется.
- **Ошибки:** отклонённый `execFile`/`exec` сохраняет `code`, `stdout` и `stderr` как у Node `child_process`.
- **Граница:** прямой импорт `node:child_process` разрешён только адаптерам `packages/core/modules/os/**` и `packages/core/modules/os-posix/**`; правило `os-process-launch` в `feod.config.mjs` ловит обход в коде сервера, CLI и доменных модулей.

## Загрузка и ограничения

Импорт `os` не загружает GTK, GIO или D-Bus и не создаёт соединения. Native-компоненты загружаются по буквальным file URL: это сохраняет ленивость при сборке Vite-конфигурации; архитектурный checker проверяет такие зависимости. Такие импорты помечаются `/* @vite-ignore */`: спецификатор разрешается во время работы, и без пометки dev-сервер печатает предупреждение о каждом импорте на каждый перезапуск.

Для неподдерживаемых ОС (всё, кроме Linux, Windows и macOS) `supported` и capabilities равны false. Список процессов возвращает `null`, сведения о хоткее показывают отсутствие поддержки. Операции с отсутствующей реализацией выбрасывают `UnsupportedPlatformError` с кодом `ERR_OS_UNSUPPORTED`, а не запускают команды другой ОС.

Capabilities означают наличие реализации, а не установленность утилит. Linux для трея и глобального хоткея требует KDE (StatusNotifier и KGlobalAccel). На Windows `nativeDesktop` тоже true: палитра запускается через GTK4 из `node-gtk` отдельным процессом, команды между запусками идут по именованному каналу, фокус окна — по HWND. Трей — иконка области уведомлений, хоткей — `RegisterHotKey`; оба живут в резиденте палитры. Каталог меню Пуск читается без GTK (`giLoader === false`). Работают каталоги (`LOCALAPPDATA`, с приоритетом `XDG_DATA_HOME`), процессы, перенос файлов, Git Bash или PowerShell, Credential Manager, меню Пуск и окно Chromium. Запуск на Windows — `bin/projector.cmd` или пункт «Projector» в меню Пуск после `vp run desktop`.

Порт сервера и модель хранения проектов — настройки приложения; они не относятся к OS-адаптеру. Импорт ключей ai-companion принимает путь аргументом:

```bash
node packages/cli/app/import-companion-key.ts /path/to/providers.json
```

## macOS: как устроено и что не поддерживается

- **Палитра:** всегда GTK, как на Linux и Windows. GTK4 ставится через Homebrew (`vp run desktop` пробует сам; `nativeDesktop` и `gtkPalette` true только при его наличии, иначе нативный режим недоступен, как на Linux без GTK). GTK обслуживается таймером из Node, а после показа процесс выводится на передний план помощником. Режим «окно» остаётся пользовательским выбором: Chromium `--app` помечается `--class=<имя>`, находится по `ps`, а `NSRunningApplication` в помощнике даёт фокус, скрытие, возврат и закрытие. Резидент печатает `PALETTE:gtk`.
- **Трей и хоткей:** значок в строке меню и глобальный хоткей (`Ctrl+Alt+Space`, `Alt+Space`) обслуживает Swift-помощник `helper.swift`: он собирается `swiftc` при первом запуске в `<данные>/projector/native` (нужны Xcode Command Line Tools). С `PROJECTOR_SHELL_TEST=1` он принимает `menu N` и `press-hotkey`, чтобы тест прогонял настоящие обработчики без прав на ввод.
- **Один экземпляр:** команда, уже доставленная резиденту, повторно не отправляется (иначе `toggle` выполнился бы дважды); пока процесс резидента жив, второй не стартует. Unix-сокет `launcher.sock` в каталоге данных (0600) + токен `launcher.token`; повторный запуск пересылает команду.
- **Каталог** — `.app` из `/Applications`, `/System/Applications`, `~/Applications`; запуск `open -a`, иконка — `.icns` → PNG через `sips`.
- **Установка (`vp run desktop` / `installDesktop`)** — `~/.local/bin/projector` и `~/Applications/Projector.app` (обёртка над командой, с `.icns` из `resources/icons`). Raycast и Spotlight индексируют `.app`, а не бинарники из `PATH`; без бандла GUI-лаунчеры Projector не находят. Повторный запуск перезаписывает бандл и регистрирует его через `lsregister`.
- **Процессы** — `ps -axo` (в том числе `tpgid` для foreground-группы), cwd — `lsof -d cwd`. Общий POSIX-код (агенты, process groups, Git askpass, Docker, bash, права `0600`) живёт в модуле `packages/core/modules/os-posix`.
- **Секреты** — Keychain через `security -i`: значение идёт по stdin (не попадает в `ps`) и хранится в base64.
- **Данные** — `~/Library/Application Support` (с приоритетом `XDG_DATA_HOME`); `moveNoReplace` — атомарное «занять и переименовать» вместо GNU `mv`.
- **Окна** — `open -na <Chromium-браузер> --args --app=…`; фокус окна по классу недоступен. Выбор папки — `osascript`.
- **Ввод в CI:** хоткей и меню проверяются настоящими HID-событиями (`CGEvent`), окно GTK-палитры — по `CGWindowListCopyWindowInfo` (показ, скрытие, повторный показ). Тест лаунчера работает с `.app`: скрытыми считаются бандлы с `LSUIElement`/`LSBackgroundOnly`.
- **Проверка** — `.github/workflows/macos.yml` (`macos-15`, Homebrew GTK4): архитектура, `vp test run` (включая `tests/macos-adapter.test.mjs`) и `test:gtk`.

## Windows: как устроено и что не поддерживается

- **Установка (`vp run desktop` / `installDesktop`)** — `%LOCALAPPDATA%\bin\projector.cmd` (CLI), тихий `projector.vbs` и ярлык в меню Пуск (`%APPDATA%\Microsoft\Windows\Start Menu\Programs\Projector.lnk`). Ярлык вызывает `wscript` → VBS с `Run(..., 0)`, чтобы не мелькало окно консоли `node.exe` (аналог `Terminal=false` у `.desktop`). Иконка — `projector.ico` из `resources/icons/256.png`. Каталог `%LOCALAPPDATA%\bin` добавляется в User PATH, если его там ещё нет (нужен новый терминал). Установка ссылается на checkout.
- **Цветовая схема палитры:** GTK4 на Windows оставляет `gtk-interface-color-scheme` в значении unsupported, и Adwaita рисуется светлой. Резидент читает режим приложений `AppsUseLightTheme` (`0` — тёмная схема) и задаёт эту настройку GTK до создания окна. Смена схемы приходит в окно трея как `ImmersiveColorSet` и применяется без перезапуска.
- **Нативные вызовы идут через PowerShell** (`ps.ts`): `Add-Type` компилирует C#. Помощник окон (`hwnd.ts`, единственное место с HWND: GTK-палитра, окна Chromium и трей) — один процесс на время жизни резидента. Секреты и каталог меню Пуск запускают новый процесс на каждый вызов. Показ палитры ставит её в центр рабочей области монитора под курсором. Опрос списка процессов (`list`) не блокирует после первого вызова: устаревший снимок отдаётся сразу, обновление идёт в фоне. Синхронно и точно считаются только `descendants` (список для завершения) и `identity` неизвестного pid. `waitForExit` не опрашивает identity — только `kill(pid, 0)`.
- **Секреты** передаются дочернему PowerShell через stdin (base64), а не через окружение или командную строку.
- **Адрес для браузера** принимается только `http(s)://` и передаётся через окружение, а не вставляется в текст скрипта.
- **Дерево процессов** завершает один `killTree` (`taskkill /T /F`, ожидается его завершение). Job Object не используется: после падения сервера дерево агента остаётся. `ProcessInfo.group/foreground` на Windows `null` (групп процессов нет), `conhost`/`OpenConsole` из списка исключены, иначе каждый PTY выглядел бы занятым.
- **Канал резидента** `\\.\pipe\dev.projector.Launcher.<пользователь>` создаётся с DACL по умолчанию (запись только владельцу, SYSTEM и администраторам); команда дополнительно требует токен из профиля, сравнение с постоянным временем.
- **Восстановление резидента:** перед принудительным завершением PID и время создания процесса сверяются с `launcher.identity.json`; старого файла `launcher.pid` для завершения недостаточно. Повторные отправки одной команды по каналу используют общий ID и выполняются один раз.
- **Запуск агентов** (`os.tools.agentLaunch`): `.cmd`-шимы идут через shell, аргументы с пробелами и метасимволами кавычатся; тот же результат читает `packages/cli/app/agent-host.ts`.
- **Права файлов:** `0600` заменён на ACL только для текущего пользователя (`os.tools.restrictToOwner`: `icacls /inheritance:r`, `/grant:r *<SID>:F`, `/remove:g` для Administrators, SYSTEM, Everyone, Users, Authenticated Users). Применяется к `integrations.json`, паролю LAN, токену резидента, файлу с токеном для Docker-клонирования и `devcontainer-trust.json`. Системные утилиты (`icacls`, `whoami`, `taskkill`) запускаются из `System32`: Git кладёт в PATH собственный `whoami`.
- **Исполняемость файла:** по расширению из `PATHEXT` и `.ps1` (`os.tools.isExecutableFile`), а не по биту режима.
- **Ссылки из терминала:** каталог берётся у каждого процесса оболочки (Git Bash — цепочка `bash`); тест `windows-adapter` показывает, что Git Bash выставляет Win32-каталог сразу после `cd`, без запуска программы.
- **Docker**: локальным считается контекст с `unix://` или `npipe://`.
- **Архивы**: `archive.py` без `resource` на Windows — память не ограничена, работают лимиты `MAX_BYTES` и `MAX_ENTRIES`.
- **Не проверяется на Windows** (тесты пропущены): симлинки на POSIX-пути, биты исполнения, `.desktop`, GIO, termios-PTY, фейковый `docker`.

## Проверка

`.github/workflows/windows.yml` на `windows-2025` запускает архитектуру и весь `vp test run`, включая `tests/windows-adapter.test.mjs`. Типы проверяет Linux-job: GIR-типы на Windows не генерируются.

`tests/os.test.mjs` проверяет выбор ОС, отсутствие чужого fallback, каталоги, процессы/cwd и перенос файлов с Unicode и конфликтом имён. Архитектурные тесты запрещают прямой доступ к подмодулям Linux и Windows и импорт Node OS-инфраструктуры в браузер.
