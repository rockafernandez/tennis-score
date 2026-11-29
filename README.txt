Tennis Score Pro · Galaxy Watch4

Página: https://rockafernandez.github.io/tennis-score/
La lógica de tenis, los partidos guardados y Deshacer se conservan.

Conectar:
1. Actualiza Tennis Button Test en el Watch4 con la APK de watch4-app/ o abre
   watch4-app/ en Android Studio y ejecútala. Java 17, Gradle 8.9, SDK 35.
2. En el reloj toca Conectar página y permite Dispositivos cercanos.
3. En Chrome de Android abre la página, inicia/recupera el partido y toca
   CONECTAR WATCH4. Selecciona el reloj que aparece por su servicio Bluetooth.
4. Usa el botón Back probado: una pulsación = jugador 1 (tú), dos en menos de
   350 ms = jugador 2 (rival). Una vibración confirma tu punto; dos, el rival.
   Deshacer está en la página. Un gesto Back también puede producir un punto.

No utiliza servidores, cuentas nuevas ni controles de música. La app ofrece
un servicio BLE local y la página guarda el punto antes de confirmarlo.
Cada evento tiene un identificador único: repetirlo no vuelve a sumar, incluso
tras recargar o deshacer. Se rechazan puntos nuevos con página oculta o partido
terminado. Deja ambas pantallas abiertas y el teléfono cerca. No está diseñado
para puntuar con la pantalla del teléfono bloqueada. La pantalla del reloj
permanece encendida mientras la app está abierta.

Si se desconecta, reconecta desde la página. No se reenvían puntos antiguos.
“Sin confirmar” significa que debes revisar el marcador antes de repetir el
punto, porque podría haberse guardado sin recibirse la confirmación.

El emparejamiento de Depuración inalámbrica en Android Studio solo instala
la app; no sustituye esta conexión Bluetooth con el navegador. La APK es para
el reloj, no para instalar en el teléfono. Puedes usar:
  adb install -r watch4-app/Tennis-Score-Watch4.apk

Si ves la versión antigua, recarga y vuelve a abrir la página para que el
service worker active la actualización. La conexión requiere Web Bluetooth;
Safari y Firefox no están soportados. Chrome en Android es la opción indicada.

Pruebas: node tests/watch4.test.cjs
Logcat del reloj: tag:TennisButtonTest
Prueba física pendiente: la compilación y pruebas automatizadas no demuestran
compatibilidad BLE real del Watch4 ni funcionamiento con un teléfono concreto.
