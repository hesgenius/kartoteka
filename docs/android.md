# Сборка и запуск на Android

Понадобятся компьютер для сборки и запуска Node.js-сервера, а также эмулятор или физическое Android-устройство. APK содержит интерфейс React/TypeScript в оболочке Capacitor. Карты, расчёт и история доступны, пока устройство видит HTTPS API.

Команды ниже рассчитаны на Windows PowerShell. Если отдельно не указано иное, запускайте их из корня клона, где лежат `package.json` и `capacitor.config.json`.

## 1. Установите инструменты

| Инструмент | Версия или настройка |
|---|---|
| Git, Node.js и npm | Node.js **22.13+** по `package.json`. Для воспроизведения веб-проверок используйте Node.js **22.20.0** и npm **10.9.3**. |
| Capacitor, Vite, TypeScript | Установятся через `npm ci`. В lock-файле зафиксированы Capacitor **8.6.3**, Vite **7.3.8**, TypeScript **5.9.3**. |
| Android Studio и JDK | Android Studio **Panda 3 Patch 1 (2025.3.3) или новее** с поддержкой AGP **9.1.1**. Для Gradle выберите **JDK 21**. Нативные модули Capacitor компилируют Java с уровнем 21. |
| Android SDK | В SDK Manager установите **Android SDK Platform 37.0**, **Android SDK Build-Tools 36.0.0** (версия по умолчанию для AGP 9.1.1), **Android SDK Platform-Tools**. Для эмулятора установите **Android Emulator** и образ **Android 17 / API 37.0 Google Play** для архитектуры компьютера. |
| Gradle | **9.3.1**, загрузится через Gradle Wrapper с проверкой SHA-256. |

В Gradle заданы `minSdk=24`, `compileSdk=37` и `targetSdk=36`. Приложение компилируется SDK 37 и использует прежние правила Android для целевой версии. В AGP включён режим совместимости со сборочными скриптами Capacitor 8. Для приёмки используйте API 37 и актуальный Android System WebView. Первая установка зависимостей и сборка требуют доступа к npm registry, Gradle distributions, Google Maven и Maven Central. [Требования API 37 и AGP](https://developer.android.com/build/releases/about-agp) · [Совместимость AGP 9.1.1](https://developer.android.com/build/releases/agp-9-1-0-release-notes).

## 2. Подготовьте чистый клон

Подставьте адрес и тег или хеш из комплекта сдачи. Если вы получили архив исходников, распакуйте его и перейдите в каталог с `package.json`.

```powershell
$repo = Read-Host 'Введите адрес репозитория'
$revision = Read-Host 'Введите тег или хеш сдачи'
git clone $repo kartoteka
Set-Location kartoteka
git checkout $revision
node --version
npm.cmd --version
npm.cmd ci
npm.cmd test
npm.cmd run typecheck
```

Ожидается установка зависимостей из `package-lock.json`, **22 пройденных Node.js-теста** и проверка типов с кодом выхода 0. Предупреждение Node.js об экспериментальном `node:sqlite` на проверенной версии допустимо.

В том же окне задайте пути к фактическому JDK 21 и SDK. Путь SDK виден в Android Studio → **Tools → SDK Manager → Android SDK Location**. При другом расположении замените значение примера.

```powershell
$env:JAVA_HOME = 'C:\path\to\jdk-21'
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:Path = "$env:JAVA_HOME\bin;$env:ANDROID_HOME\platform-tools;$env:Path"
java -version
adb version
Test-Path "$env:ANDROID_HOME\platforms\android-37.0\android.jar"
```

Ожидаются Java 21, вывод версии ADB и `True` для платформы SDK. Для сборки из Android Studio установите тот же JDK в **Settings → Build, Execution, Deployment → Build Tools → Gradle → Gradle JDK**. Если Studio создаст `android/local.properties`, оставьте этот файл локально.

## 3. Запустите отдельный сервер для приёмки

В новом окне PowerShell из корня клона выполните:

```powershell
$env:KARTOTEKA_HOST = '127.0.0.1'
$env:KARTOTEKA_PORT = '8787'
$env:KARTOTEKA_DB = Join-Path $PWD ('data\android-demo-' + [guid]::NewGuid().ToString('N') + '.sqlite')
npm.cmd start
```

Оставьте окно открытым. Сервер выведет `Картотека: http://127.0.0.1:8787`. Файл базы создаётся автоматически. Для продолжения того же прогона при перезапуске повторите только `npm.cmd start` в этом окне, чтобы сохранить путь базы.

В окне сборки проверьте API. Первый запрос должен вернуть каталог, второй — пустой массив для новой базы.

```powershell
curl.exe --fail-with-body 'http://127.0.0.1:8787/api/merchants'
curl.exe --fail-with-body 'http://127.0.0.1:8787/api/purchases'
```

## 4. Подключите устройство к HTTPS API

Если подготовлен доступный с Android адрес API с доверенным сертификатом, используйте его. Адрес должен вести к выделенной демонстрационной базе. Для самостоятельного запуска сервера из клона подходит закрытая сеть **Tailscale Serve**:

1. Установите Tailscale на компьютер и на Android. Для эмулятора с образом Google Play установите приложение через Play Store внутри эмулятора. Подключите оба устройства к одной частной сети Tailscale с разрешённым доступом к машине сборки. Используйте собственную сеть или адрес и приглашение, которые автор передал для проверки. Инструкции: [установка Tailscale](https://tailscale.com/download) и [Tailscale Serve](https://tailscale.com/docs/reference/examples/serve).
2. Пока Node.js слушает `127.0.0.1:8787`, на Windows в отдельном терминале администратора выполните:

   ```powershell
   tailscale serve http://127.0.0.1:8787
   ```

   Если Tailscale предложит включить HTTPS, подтвердите настройку в своей сети по ссылке из терминала. Оставьте команду работать. Вывод покажет адрес вида `https://<имя-компьютера>.<имя-сети>.ts.net`. Режим Serve ограничивает доступ участниками сети согласно её правилам.
3. Откройте на Android в Chrome адрес с окончанием `/api/merchants`. Ожидается JSON с «Лавкой» и другими тестовыми магазинами, без предупреждения о сертификате. Повторите на компьютере следующий запрос для проверки заголовков CORS, подставив то же имя:

   ```powershell
   $api = 'https://android-demo.example.com/api'
   curl.exe --fail-with-body -i -X OPTIONS "$api/compare" -H 'Origin: https://localhost' -H 'Access-Control-Request-Method: POST' -H 'Access-Control-Request-Headers: content-type'
   ```

   `android-demo.example.com` — пример имени. Ожидаются HTTP 204, `Access-Control-Allow-Origin: https://localhost` и разрешение заголовка `Content-Type`. При использовании другого прокси он должен сохранить путь и эти ответы сервера.

Android-клиент обращается к API из WebView с origin `https://localhost`. URL вида `http://10.0.2.2:8787/api` для эмулятора и обычный HTTP через ADB reverse не проходят проверку `native:sync`. Node.js-сервер сам обслуживает HTTP, поэтому для Android нужен описанный HTTPS-прокси или предоставленный демонстрационный HTTPS-адрес. Сервер PoC работает с одним профилем без аутентификации. Ограничивайте доступ на уровне сети и используйте синтетические данные. Адрес API встраивается в APK, поэтому передавайте приглашение в сеть отдельно и храните токены и пароли вне `VITE_*` и репозитория.

## 5. Соберите APK

Из корня клона в окне сборки выполните:

```powershell
$env:VITE_API_BASE_URL = $api
npm.cmd run native:sync -- android
if ($LASTEXITCODE -ne 0) { throw 'Синхронизация Android не выполнена' }

Push-Location android
try {
    .\gradlew.bat --version
    .\gradlew.bat :app:assembleDebug
    if ($LASTEXITCODE -ne 0) { throw 'Сборка APK завершилась ошибкой' }
} finally {
    Pop-Location
}
Get-Item .\android\app\build\outputs\apk\debug\app-debug.apk
```

`native:sync` проверяет HTTPS-адрес с окончанием `/api`, собирает `dist/` и копирует веб-ресурсы и конфигурацию в Android-проект. `gradlew --version` должен показать Gradle 9.3.1 и JDK 21. Сборка должна завершиться сообщением `BUILD SUCCESSFUL`. APK уже подписан локальным debug-ключом, отдельные ключи, `google-services.json` и учётные данные банков не нужны. При смене API повторите синхронизацию, сборку и установку.

На macOS/Linux используйте POSIX-терминал, команды `npm` и `curl`, переменные через `export` и запуск Wrapper из корня через `(cd android && ./gradlew :app:assembleDebug)`. Путь к APK тот же. Пошаговые команды и отчёт о проверке относятся к Windows.

## 6. Установите и запустите

**Эмулятор.** В Android Studio откройте **Tools → Device Manager → Create device**, выберите телефон и образ Android 17 Google Play (API 37.0). Запустите AVD, дождитесь домашнего экрана, войдите в закрытую сеть при необходимости и проверьте HTTPS API внутри эмулятора.

**Физическое устройство.** Включите параметры разработчика и **Отладку по USB**. Подключите телефон кабелем с передачей данных, разблокируйте экран и подтвердите запрос на отладку. На Windows может потребоваться OEM-драйвер USB. Подключите телефон к сети демонстрации и проверьте HTTPS API в браузере телефона.

Из корня клона в окне сборки:

```powershell
adb devices -l
$serial = Read-Host 'Скопируйте серийный номер устройства со статусом device'
adb -s $serial shell getprop ro.build.version.sdk
adb -s $serial install -r .\android\app\build\outputs\apk\debug\app-debug.apk
adb -s $serial shell am start -n app.kartoteka.poc/.MainActivity
```

Ожидаются статус `device`, номер API устройства, ответ установки `Success` и экран «Проверить покупку». Откройте «Карты» и «История». Для новой базы оба раздела должны загрузиться с пустым состоянием. Затем выполните [сценарии ручной приёмки](acceptance.md).

## 7. Если этап завершился ошибкой

| Симптом | Что проверить |
|---|---|
| `npm.ps1 cannot be loaded` | В PowerShell используйте `npm.cmd`. |
| `Укажите HTTPS-адрес API…` | Проверьте `$env:VITE_API_BASE_URL` в окне сборки. Нужен `https://` и точное окончание `/api` без завершающего слеша, query или fragment. |
| `SDK location not found` или отсутствует `android-37.0` | Проверьте `ANDROID_HOME` или `sdk.dir` в локальном `android/local.properties`. Проверьте наличие пакетов Platform 37.0 и Build-Tools 36.0.0 в SDK Manager. |
| `UnknownHostException` при скачивании Gradle | Проверьте DNS и доступ компьютера к `services.gradle.org` и адресу перенаправления, затем повторите Wrapper. При использовании прокси организации настройте его локально для Gradle. |
| `invalid source release: 21` либо не найден модуль `capacitor-cordova-android-plugins` | Для первой ошибки проверьте JDK Gradle. Для второй повторите `npm ci` и `native:sync` из корня, затем запустите Wrapper из `android/`. |
| ADB показывает `unauthorized`, `offline` или пустой список | Подтвердите отладку на разблокированном устройстве, проверьте USB-кабель и драйвер или дождитесь полной загрузки AVD. |
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE` | Прежний APK подписан другим ключом. Для чистого прогона удалите прежнюю «Картотеку» через настройки Android, если её локальные данные можно потерять, затем повторите установку. Для чистого серверного профиля отдельно создайте новую SQLite-базу. |
| Интерфейс открыт, но карты, каталог или история не грузятся | Проверьте Node.js и HTTPS-прокси, доступ к `/api/merchants` с Android, доверие к сертификату, CORS и адрес, который использовался при последней сборке. |
| Приложение закрывается сразу после старта | Зафиксируйте модель, API и вывод `adb -s $serial logcat -d -s AndroidRuntime Capacitor`. Проверьте версию WebView и повторите на API 37. |

После прогона закройте демонстрационный доступ: остановите Serve и Node.js через Ctrl+C в их терминалах. Зафиксируйте версии, команды и результаты в [сводке проверок](../demo/test-summary.md).
