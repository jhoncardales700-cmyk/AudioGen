# AudioGen

Generador web de texto a voz con descarga MP3, reproductor y biblioteca local. Esta edición utiliza **edge-tts**, un cliente comunitario que accede al servicio de lectura en voz alta en línea de Microsoft Edge. No requiere clave API, cuenta de Google Cloud ni tarjeta.

> **Transparencia:** edge-tts no es una API oficial de Microsoft ni un servicio con SLA. Es un proyecto comunitario que utiliza el servicio en línea de Edge; puede cambiar, limitar solicitudes o dejar de funcionar si el proveedor modifica el acceso. Requiere internet y no garantiza disponibilidad ilimitada.

## Requisitos

- Node.js 20.6 o posterior.
- Python 3.9 o posterior y pip.
- Conexión a internet en el servidor.

## Instalación

```bash
# Instala el motor TTS gratuito
python -m pip install -r requirements.txt

# Inicia AudioGen
npm start
```

Abre `http://localhost:3000`.

Si tu sistema usa `python3` o `pip3`, ejecuta `python3 -m pip install -r requirements.txt`. En Windows, asegúrate de que la carpeta Scripts de Python esté en PATH.

Opcionalmente, define `EDGE_TTS_BIN` en `.env` si el ejecutable tiene otro nombre. No se necesitan credenciales, claves API ni variables secretas.

## Voces incluidas

- Español de Colombia: Salomé (femenina) y Gonzalo (masculina).
- Inglés de Estados Unidos: Aria (femenina) y Guy (masculina).

La velocidad se traduce al control de tasa de Edge TTS. El control de tono se aproxima en Hz a partir del deslizador de semitonos.

## Funciones

- Texto de entrada con límite de 4.500 bytes.
- Selector de español/inglés y voz femenina/masculina.
- Velocidad y tono.
- Generación MP3 real en el servidor mediante el ejecutable `edge-tts`.
- Reproductor con reproducir, pausar, detener y progreso.
- Descarga del MP3 generado.
- Historial persistente en IndexedDB del dispositivo, con reproducción, descarga y borrado.
- Indicador de estado y mensajes de error; no se simulan generaciones.
- Límite básico de 12 solicitudes por minuto por IP.

Los MP3 temporales del servidor se eliminan tras cada respuesta. El historial se guarda solo en el navegador del dispositivo y no se sincroniza entre dispositivos.

## Despliegue

El servidor de producción también debe tener Python y `edge-tts` instalado. Instala los requisitos durante el build/deploy y ejecuta `npm start`. El servicio necesita salida a internet. Usa HTTPS y aplica autenticación y límites adicionales si expones la aplicación públicamente.

## Aviso de costos y privacidad

El paquete no solicita una clave API ni requiere configurar facturación de Google Cloud. Eso no significa que el servicio externo garantice uso comercial ilimitado o disponibilidad permanente. El texto se envía al servicio en línea de voz de Edge para sintetizarlo; no uses contenido confidencial sin revisar las condiciones y políticas aplicables.

## Referencias

- Proyecto y documentación: https://github.com/rany2/edge-tts
- Paquete e instalación: https://pypi.org/project/edge-tts/
